import { activeTable } from "./active-records";
import { setting } from "../app/lib";
import { addDays, today, validPlan } from "./calendar";
import { transaction } from "./database";
import { duesConfig } from "./dues";
import { HttpError } from "./security";

type Binding = string | number;
type MemberListRow = {
  id: string;
  name: string;
  email: string;
  phone: string;
  number: string;
  status: "active" | "overdue" | "inactive";
  preferredPlan: string;
  paidUntil: string | null;
  enabled: number;
  emailVerified: number;
  outstanding: number | string;
};

type Totals = {
  all: number;
  upToDate: number;
  owing: number;
  overdue: number;
  expiring: number;
  outstanding: number | string;
};

type DuesHistoryRow = {
  id: string;
  memberId: string;
  name: string;
  email: string;
  reference: string;
  externalReference: string | null;
  plan: string;
  amountKobo: number | string;
  chargedKobo: number | string | null;
  status: string;
  source: string;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string | null;
  createdAt: string;
  approvedBy: string | null;
};

export function paging(params: URLSearchParams) {
  const page = Number(params.get("page") ?? 1);
  const size = Number(params.get("size") ?? 25);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 1_000_000 ||
    ![10, 25, 50, 100].includes(size)
  )
    throw new HttpError("Choose a valid page and page size");
  return { page, size, offset: (page - 1) * size };
}

export function recordDirection(params: URLSearchParams): "ASC" | "DESC" {
  const direction = params.get("direction") ?? "asc";
  if (direction === "asc") return "ASC";
  if (direction === "desc") return "DESC";
  throw new HttpError("Invalid record order");
}

export function option(
  params: URLSearchParams,
  name: string,
  choices: string[],
) {
  const value = params.get(name) ?? "all";
  if (!choices.includes(value))
    throw new HttpError("Invalid " + name + " filter");
  return value;
}

export function textParam(params: URLSearchParams, name: string) {
  const value = (params.get(name) || "").trim();
  if (value.length > 255) throw new HttpError("Search exceeds 255 characters");
  return value;
}

export function dateParam(params: URLSearchParams, name: string) {
  const value = params.get(name) || "";
  if (!value) return "";
  const parsed = new Date(value + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  )
    throw new HttpError("Enter a valid date");
  return value;
}

export function contains(value: string) {
  return "%" + value.toLowerCase().replace(/[!%_]/g, "!$&") + "%";
}

export async function memberScope(params: URLSearchParams) {
  const cohort = option(params, "cohort", [
    "all",
    "up-to-date",
    "owing",
    "overdue",
    "expiring",
  ]);
  const status = option(params, "status", [
    "all",
    "active",
    "overdue",
    "inactive",
  ]);
  const plan = option(params, "plan", [
    "all",
    "monthly",
    "quarterly",
    "annually",
  ]);
  const from = dateParam(params, "expiryFrom");
  const to = dateParam(params, "expiryTo");
  if (from && to && from > to)
    throw new HttpError("Expiry start date must be on or before the end date");

  const [mode, config] = await Promise.all([
    params.has("mode")
      ? option(params, "mode", ["test", "live"])
      : setting("paystack_mode", "test"),
    duesConfig(),
  ]);
  const date = today();
  const until = addDays(date, 30);
  const cutoff = addDays(date, -config.graceDays);
  const paidCutoff = addDays(cutoff, -1);
  // The existing calendar rule is inclusive through grace days. The bound
  // cutoffs express membershipStatus for SQL filtering and accurate paging.
  const classified = `WITH member_status AS (
    SELECT m.id, m.name, m.email, m.phone, m.enabled, m.email_verified_at IS NOT NULL AS emailVerified, m.created_at, NULLIF(m.paid_until,'') AS paidUntil, r.number,
           CASE WHEN BINARY m.preferred_plan IN ('monthly','quarterly','annually')
                THEN m.preferred_plan ELSE 'monthly' END AS preferredPlan,
           CASE
             WHEN m.enabled=0 THEN 'inactive'
             WHEN ?=0 THEN 'active'
             WHEN m.paid_until>=? THEN 'active'
             WHEN ?>=? OR m.paid_until>=? OR ((m.paid_until IS NULL OR m.paid_until='') AND LEFT(m.created_at,10)>=?) THEN 'overdue'
             ELSE 'inactive' END AS status
    FROM ${activeTable("member")} m JOIN ${activeTable("registration")} r ON r.id=m.registration_id
    WHERE m.mode=? AND NOT EXISTS(SELECT 1 FROM member_erasures e WHERE e.member_id=m.id)
  ), member_balances AS (
    SELECT member_status.*,
           CASE WHEN enabled<>0 AND status<>'active' THEN
             CASE preferredPlan WHEN 'quarterly' THEN ? WHEN 'annually' THEN ? ELSE ? END
           ELSE 0 END AS outstanding
    FROM member_status
  )`;
  const common = [
    Number(config.collecting),
    date,
    config.startsOn || "",
    cutoff,
    paidCutoff,
    cutoff,
    mode,
    config.prices.quarterly,
    config.prices.annually,
    config.prices.monthly,
  ];
  const filters: string[] = [];
  const values: Binding[] = [];
  function add(condition: string, value?: Binding) {
    filters.push(condition);
    if (value !== undefined) values.push(value);
  }
  for (const field of ["name", "email", "phone"]) {
    const value = textParam(params, field);
    if (value) add(`LOWER(${field}) LIKE ? ESCAPE '!'`, contains(value));
  }
  if (status !== "all") add("status=?", status);
  if (plan !== "all") add("preferredPlan=?", plan);
  if (from) add("paidUntil>=?", from);
  if (to) add("paidUntil<=?", to);
  if (cohort === "up-to-date") add("status='active'");
  if (cohort === "owing") add("outstanding>0");
  if (cohort === "overdue") add("status='overdue'");
  if (cohort === "expiring") {
    add("status='active'");
    add("paidUntil<=?", until);
  }
  return {
    classified,
    common,
    date,
    until,
    mode,
    where: filters.length ? " WHERE " + filters.join(" AND ") : "",
    values,
  };
}

export async function listMembers(params: URLSearchParams) {
  const { page, size, offset } = paging(params);
  const direction = recordDirection(params);
  const { classified, common, date, until, mode, where, values } =
    await memberScope(params);
  return transaction(async (db) => {
    const total = await db
      .prepare(
        classified + " SELECT COUNT(*) AS n FROM member_balances" + where,
      )
      .bind(...common, ...values)
      .first<{ n: number }>();
    const totals = await db
      .prepare(
        classified +
          `
      SELECT COUNT(*) AS \`all\`, COUNT(CASE WHEN status='active' THEN 1 END) AS upToDate,
             COUNT(CASE WHEN outstanding>0 THEN 1 END) AS owing,
             COUNT(CASE WHEN status='overdue' THEN 1 END) AS overdue,
             COUNT(CASE WHEN status='active' AND paidUntil<=? THEN 1 END) AS expiring,
             COALESCE(SUM(outstanding),0) AS outstanding
      FROM member_balances`,
      )
      .bind(...common, until)
      .first<Totals>();
    const { results: members } = await db
      .prepare(
        classified +
          `
      SELECT id,name,email,phone,number,status,enabled,emailVerified,preferredPlan,paidUntil,outstanding
      FROM member_balances` +
          where +
          ` ORDER BY created_at ${direction}, id ${direction} LIMIT ? OFFSET ?`,
      )
      .bind(...common, ...values, size, offset)
      .all<MemberListRow>();
    const memberIds = members.map((member) => member.id);
    const paid = new Map<
      string,
      { paidKobo: number | string; pending: number }
    >();
    const coverage = new Map<
      string,
      { plan: string; start: string; end: string }
    >();
    if (memberIds.length) {
      const placeholders = memberIds.map(() => "?").join(",");
      const { results: amounts } = await db
        .prepare(
          `
        SELECT member_id AS memberId, SUM(CASE WHEN status='SUCCESS' THEN amount_kobo ELSE 0 END) AS paidKobo,
               COUNT(CASE WHEN status='PENDING' THEN 1 END) AS pending
        FROM ${activeTable("dues")} dues_payments WHERE mode=? AND member_id IN (${placeholders}) GROUP BY member_id`,
        )
        .bind(mode, ...memberIds)
        .all<{
          memberId: string;
          paidKobo: number | string;
          pending: number;
        }>();
      for (const amount of amounts) paid.set(amount.memberId, amount);
      const { results: periods } = await db
        .prepare(
          `
        SELECT member_id AS memberId, plan, period_start AS periodStart, period_end AS periodEnd
        FROM ${activeTable("dues")} dues_payments WHERE mode=? AND member_id IN (${placeholders})
           AND status='SUCCESS' AND period_start<=? AND period_end>=?
        ORDER BY created_at DESC,id DESC`,
        )
        .bind(mode, ...memberIds, date, date)
        .all<{
          memberId: string;
          plan: string;
          periodStart: string;
          periodEnd: string;
        }>();
      for (const period of periods) {
        if (!coverage.has(period.memberId))
          coverage.set(period.memberId, {
            plan: period.plan,
            start: period.periodStart,
            end: period.periodEnd,
          });
      }
    }
    return {
      page,
      size,
      mode,
      date,
      expiringThrough: until,
      total: total?.n ?? 0,
      totals,
      members: members.map((member) => ({
        ...member,
        outstanding: Number(member.outstanding),
        amountPaid: Number(paid.get(member.id)?.paidKobo ?? 0) / 100,
        pendingPayments: paid.get(member.id)?.pending ?? 0,
        currentPeriod: coverage.get(member.id) ?? null,
      })),
    };
  });
}

export async function listRenewals(params: URLSearchParams) {
  const { page, size, offset } = paging(params);
  const direction = recordDirection(params);
  const status = option(params, "status", ["all", "SUCCESS", "PENDING"]);
  const plan = params.get("plan") ?? "all";
  if (plan !== "all" && !validPlan(plan))
    throw new HttpError("Invalid plan filter");
  const search = textParam(params, "search");
  const [mode, config] = await Promise.all([
    setting("paystack_mode", "test"),
    duesConfig(),
  ]);
  const filters = ["d.mode=?", "m.mode=?"];
  const values: Binding[] = [mode, mode];
  if (status !== "all") {
    filters.push("d.status=?");
    values.push(status);
  }
  if (plan !== "all") {
    filters.push("d.plan=?");
    values.push(plan);
  }
  if (search) {
    const columns = [
      "m.name",
      "m.email",
      "d.reference",
      "d.external_reference",
    ];
    filters.push(
      "(" +
        columns
          .map((column) => `LOWER(${column}) LIKE ? ESCAPE '!'`)
          .join(" OR ") +
        ")",
    );
    values.push(...columns.map(() => contains(search)));
  }
  const source =
    ` FROM ${activeTable("dues")} d JOIN ${activeTable("member")} m ON m.id=d.member_id WHERE ` +
    filters.join(" AND ");
  return transaction(async (db) => {
    const total = await db
      .prepare("SELECT COUNT(*) AS n" + source)
      .bind(...values)
      .first<{ n: number }>();
    const summary = await db
      .prepare(
        `
      SELECT COUNT(CASE WHEN d.status='SUCCESS' THEN 1 END) AS paid,
             COUNT(CASE WHEN d.status='PENDING' THEN 1 END) AS pending,
             COALESCE(SUM(CASE WHEN d.status='SUCCESS' THEN d.amount_kobo ELSE 0 END),0) AS paidKobo
      FROM ${activeTable("dues")} d JOIN ${activeTable("member")} m ON m.id=d.member_id WHERE d.mode=? AND m.mode=?`,
      )
      .bind(mode, mode)
      .first<{ paid: number; pending: number; paidKobo: number | string }>();
    const { results: renewals } = await db
      .prepare(
        `
      SELECT d.id, d.member_id AS memberId, m.name, m.email, d.reference, d.external_reference AS externalReference,
             d.plan,d.amount_kobo AS amountKobo,d.charged_kobo AS chargedKobo,d.status,d.source,
             d.period_start AS periodStart,d.period_end AS periodEnd,d.paid_at AS paidAt,
             d.created_at AS createdAt,d.approved_by AS approvedBy` +
          source +
          ` ORDER BY d.created_at ${direction},d.id ${direction} LIMIT ? OFFSET ?`,
      )
      .bind(...values, size, offset)
      .all<DuesHistoryRow>();
    return {
      page,
      size,
      mode,
      total: total?.n ?? 0,
      renewals,
      config,
      summary,
    };
  });
}

export type MemberList = Awaited<ReturnType<typeof listMembers>>;
export type RenewalList = Awaited<ReturnType<typeof listRenewals>>;
