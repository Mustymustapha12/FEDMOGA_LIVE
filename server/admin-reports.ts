import { activeRecord, activeTable } from "./active-records";
import { setting } from "../app/lib";
import { csvLine, reportSequence } from "../app/report-data";
import { database, ensureDatabase, getPool, transaction } from "./database";
import {
  contains,
  dateParam,
  memberScope,
  option,
  paging,
  recordDirection,
  textParam,
} from "./membership-admin";
import { HttpError } from "./security";

export type ReportKind = "registrations" | "members" | "payments";
type Binding = string | number;
type Count = number | string;
type ReportRow = Record<string, string | number | null> & {
  rowKey: string;
  sortAt: string;
};
type Definition = {
  until?: string;
  cte: string;
  values: Binding[];
  summary: string;
  columns: string[];
  headings: string[];
  kobo?: string[];
};

export function reportKind(value: string | null): ReportKind {
  if (value === "registrations" || value === "members" || value === "payments")
    return value;
  throw new HttpError("Invalid report");
}

function dateBounds(params: URLSearchParams, name: string) {
  const from = dateParam(params, name + "From");
  const to = dateParam(params, name + "To");
  if (from && to && from > to)
    throw new HttpError("Start date must be on or before the end date");
  return { from, to };
}
function whereFilters() {
  const conditions: string[] = [];
  const values: Binding[] = [];
  return {
    add(sql: string, value?: Binding) {
      conditions.push(sql);
      if (value !== undefined) values.push(value);
    },
    get sql() {
      return conditions.length ? " WHERE " + conditions.join(" AND ") : "";
    },
    values,
  };
}

export async function membershipReportScope(
  params: URLSearchParams,
  memberId?: string,
) {
  const { from, to } = dateBounds(params, "payment");
  const { classified, common, where, values, mode, until } =
    await memberScope(params);
  const paymentWhere = whereFilters();
  paymentWhere.add("d.mode=?", mode);
  if (from) paymentWhere.add("d.paid_at>=?", from);
  if (to) paymentWhere.add("LEFT(d.paid_at,10)<=?", to);
  const baseWhere =
    where + (memberId ? (where ? " AND" : " WHERE") + " id=?" : "");
  return {
    mode,
    until,
    cte:
      classified +
      `, candidates AS (
      SELECT * FROM member_balances${baseWhere}
    ), dues_summary AS (
      SELECT d.member_id AS memberId,
        SUM(CASE WHEN d.status='SUCCESS' THEN d.amount_kobo ELSE 0 END) AS paidKobo,
        COUNT(CASE WHEN d.status='SUCCESS' THEN 1 END) AS confirmed,
        COUNT(CASE WHEN d.status='PENDING' THEN 1 END) AS pending,
        COUNT(CASE WHEN d.status='SUCCESS' AND d.period_start IS NOT NULL AND d.period_end IS NOT NULL THEN 1 END) AS renewals,
        MAX(CASE WHEN d.status='SUCCESS' THEN d.paid_at END) AS lastPaid
      FROM ${activeTable("dues")} d JOIN candidates c ON c.id=d.member_id${paymentWhere.sql} GROUP BY d.member_id
    ), report_rows AS (
      SELECT c.id AS rowKey,c.created_at AS sortAt,c.id,c.number,c.name,c.email,c.phone,c.status,c.preferredPlan,c.paidUntil,
        c.outstanding,COALESCE(d.paidKobo,0) AS paidKobo,COALESCE(d.confirmed,0) AS confirmed,
        COALESCE(d.pending,0) AS pending,COALESCE(d.renewals,0) AS renewals,d.lastPaid
      FROM candidates c LEFT JOIN dues_summary d ON d.memberId=c.id
      ${from || to ? "WHERE d.memberId IS NOT NULL" : ""}
    )`,
    values: [
      ...common,
      ...values,
      ...(memberId ? [memberId] : []),
      ...paymentWhere.values,
    ],
  };
}

async function definition(
  kind: ReportKind,
  params: URLSearchParams,
): Promise<Definition> {
  if (kind === "members") {
    const scope = await membershipReportScope(params);
    return {
      ...scope,
      summary: `COUNT(*) AS total, COUNT(CASE WHEN status='active' THEN 1 END) AS active,
        COUNT(CASE WHEN outstanding>0 THEN 1 END) AS owing, COUNT(CASE WHEN status='overdue' THEN 1 END) AS overdue,
        COUNT(CASE WHEN status='active' AND paidUntil<=? THEN 1 END) AS expiring,
        COUNT(CASE WHEN preferredPlan='monthly' THEN 1 END) AS monthly,
        COUNT(CASE WHEN preferredPlan='quarterly' THEN 1 END) AS quarterly,
        COUNT(CASE WHEN preferredPlan='annually' THEN 1 END) AS annually,
        COALESCE(SUM(outstanding),0) AS estimatedOutstanding,COALESCE(SUM(confirmed),0) AS confirmedPayments,
        COALESCE(SUM(pending),0) AS pendingPayments,COALESCE(SUM(renewals),0) AS renewals`,
      // Summary parameters follow CTE parameters. Row and export queries use the same CTE bindings.
      columns: [
        "id",
        "number",
        "name",
        "email",
        "phone",
        "status",
        "preferredPlan",
        "paidKobo",
        "outstanding",
        "paidUntil",
        "lastPaid",
        "renewals",
        "pending",
      ],
      headings: [
        "Member ID",
        "Registration number",
        "Name",
        "Email",
        "Phone",
        "Membership status",
        "Dues plan",
        "Confirmed dues paid (NGN)",
        "Estimated outstanding (NGN)",
        "Expiry date",
        "Last confirmed payment",
        "Confirmed renewals",
        "Pending dues attempts",
      ],
      kobo: ["paidKobo"],
    };
  }
  const mode = params.has("mode")
    ? option(params, "mode", ["all", "test", "live"])
    : await setting("paystack_mode", "test");
  const combined =
    kind === "registrations" && params.get("recordView") === "combined";
  const combinedField = (jsonKey: string, column: string) =>
    combined
      ? `COALESCE(JSON_UNQUOTE(JSON_EXTRACT(person.profile_json,'$.${jsonKey}')),${column})`
      : column;
  const status = option(params, "status", [
    "all",
    "SUCCESS",
    "PENDING",
    "FAILED",
    "AWAITING_APPROVAL",
    "REJECTED",
  ]);
  const method = option(params, "method", ["all", "online", "manual"]);
  const completed = option(params, "completion", [
    "all",
    "completed",
    "incomplete",
    "paid-incomplete",
  ]);
  const category =
    kind === "payments"
      ? option(params, "category", ["all", "registration", "dues"])
      : "registration";
  const filters = whereFilters();
  if (status !== "all") filters.add("status=?", status);
  if (method !== "all") filters.add("method=?", method);
  if (completed !== "all")
    filters.add("completed=?", completed === "completed" ? 1 : 0);
  if (completed === "paid-incomplete") filters.add("status='SUCCESS'");
  const modeFilter = (column: string) =>
    mode === "all" ? "" : ` AND ${column}=?`;
  if (category !== "all") filters.add("category=?", category);
  for (const field of ["name", "email", "phone"]) {
    const value = textParam(params, field);
    if (value)
      filters.add(`LOWER(${field}) LIKE ? ESCAPE '!'`, contains(value));
  }
  const reference = textParam(params, "reference");
  if (reference)
    filters.add("LOWER(reference) LIKE ? ESCAPE '!'", contains(reference));
  for (const [name, column] of [
    ["registration", "sortAt"],
    ["payment", "paidAt"],
  ]) {
    const { from, to } = dateBounds(params, name);
    if (from) filters.add(column + ">=?", from);
    if (to) filters.add("LEFT(" + column + ",10)<=?", to);
  }
  const dues =
    kind === "payments"
      ? `UNION ALL
    SELECT CONCAT('dues:',d.id),d.created_at,'dues',d.id,r.id,r.number,m.id,m.name,m.email,m.phone,r.created_at,1,
      CASE WHEN d.source='Manual' THEN 'manual' ELSE 'online' END,
      d.status,d.amount_kobo,COALESCE(d.external_reference,d.reference),d.paid_at,d.approved_by,
      IF(d.source='Manual' AND d.status='SUCCESS',d.created_at,NULL),NULL,NULL,d.plan,d.period_start,d.period_end,d.mode,NULL,NULL,0
    FROM ${activeTable("dues")} d JOIN ${activeTable("member")} m ON m.id=d.member_id JOIN ${activeTable("registration")} r ON r.id=m.registration_id
    WHERE 1=1${modeFilter("d.mode")}${modeFilter("m.mode")}`
      : "";
  return {
    cte: `WITH ledger AS (
      SELECT CONCAT('registration:',p.id) AS rowKey, COALESCE(r.created_at,p.created_at) AS sortAt,
        'registration' AS category,p.id AS paymentId,r.id AS registrationId,r.number AS number,m.id AS memberId,
        ${combinedField("fullName", "p.full_name")} AS name,${combinedField("email", "p.email")} AS email,${combinedField("phone", "p.phone")} AS phone,r.created_at AS registeredAt,IF(r.id IS NULL,0,1) AS completed,
        IF(a.payment_id IS NULL,'online','manual') AS method,p.status,p.amount_kobo AS amountKobo,
        COALESCE(a.external_reference,p.reference) AS reference,p.paid_at AS paidAt,a.approved_by AS approvedBy,
        a.approved_at AS approvedAt,NULL AS reportedDate,NULL AS submittedBy,NULL AS plan,NULL AS periodStart,NULL AS periodEnd,p.mode AS paymentMode,NULL AS rejectedBy,NULL AS rejectedAt,
        ${combined ? "person.payment_id IS NOT NULL" : "0"} AS consolidated
      FROM ${activeTable("payment")} p LEFT JOIN ${activeTable("registration")} r ON r.payment_id=p.id
      LEFT JOIN ${activeTable("member")} m ON m.registration_id=r.id LEFT JOIN manual_payments a ON a.payment_id=p.id
      ${combined ? `LEFT JOIN registration_consolidations person ON person.payment_id=p.id AND ${activeRecord("payment", "person.primary_payment_id")}` : ""}
      WHERE 1=1${modeFilter("p.mode")}
      ${combined ? "AND (person.payment_id IS NULL OR person.payment_id=person.primary_payment_id)" : ""}
      UNION ALL
      SELECT CONCAT('intake:',s.id),s.created_at,'registration',NULL,NULL,NULL,NULL,s.name,s.email,s.phone,NULL,0,
        'manual',IF(j.id IS NULL,'AWAITING_APPROVAL','REJECTED'),s.amount_kobo,s.external_reference,NULL,NULL,NULL,s.reported_date,s.submitted_by,NULL,NULL,NULL,s.mode,j.actor,j.created_at,0
      FROM ${activeTable("transfer")} s
      LEFT JOIN audit_logs j ON j.target=s.id AND j.action='manual_payment.rejected'
      WHERE s.approved_payment_id IS NULL${modeFilter("s.mode")}
      ${dues}
    ), report_rows AS (SELECT * FROM ledger${filters.sql})`,
    values: [
      ...(mode === "all" ? [] : dues ? [mode, mode, mode, mode] : [mode, mode]),
      ...filters.values,
    ],
    summary: `COUNT(*) AS total,
      COUNT(CASE WHEN registrationId IS NOT NULL AND category='registration' THEN 1 END) AS completed,
      COUNT(CASE WHEN completed=0 THEN 1 END) AS incomplete,
      COUNT(CASE WHEN status='SUCCESS' THEN 1 END) AS paid,
      COUNT(CASE WHEN status='PENDING' THEN 1 END) AS pending,
      COUNT(CASE WHEN status='FAILED' THEN 1 END) AS failed,
      COUNT(CASE WHEN status='AWAITING_APPROVAL' THEN 1 END) AS awaiting,
      COUNT(CASE WHEN status='SUCCESS' AND method='manual' THEN 1 END) AS approvedBank,
      COUNT(CASE WHEN method='online' THEN 1 END) AS online,
      COUNT(CASE WHEN method='manual' THEN 1 END) AS bank,
      COALESCE(SUM(CASE WHEN status='SUCCESS' AND category='registration' THEN amountKobo ELSE 0 END),0) AS registrationPaidKobo,
      COALESCE(SUM(CASE WHEN status='SUCCESS' AND category='dues' THEN amountKobo ELSE 0 END),0) AS duesPaidKobo`,
    columns: [
      "registrationId",
      "number",
      "memberId",
      "name",
      "email",
      "phone",
      "registeredAt",
      "sortAt",
      "completed",
      "category",
      "method",
      "status",
      "amountKobo",
      "reference",
      "paidAt",
      "approvedBy",
      "approvedAt",
      "reportedDate",
      "submittedBy",
      "plan",
      "periodStart",
      "periodEnd",
      "paymentMode",
      "rejectedBy",
      "rejectedAt",
    ],
    headings: [
      "Registration ID",
      "Registration number",
      "Member ID",
      "Name",
      "Email",
      "Phone",
      "Registration date",
      "Record date",
      "Registration complete",
      "Payment category",
      "Payment method",
      "Payment status",
      "Recorded amount (NGN)",
      "Transaction reference",
      "Payment date",
      "Approved by",
      "Approved on",
      "Reported transfer date",
      "Submitted by",
      "Dues plan",
      "Coverage start",
      "Coverage end",
      "Payment mode",
      "Rejected by",
      "Rejected on",
    ],
    kobo: ["amountKobo"],
  };
}

export async function reportPage(kind: ReportKind, params: URLSearchParams) {
  const { page, size, offset } = paging(params);
  const direction = recordDirection(params);
  const query = await definition(kind, params);
  return transaction(async (db) => {
    const summary = await db
      .prepare(query.cte + " SELECT " + query.summary + " FROM report_rows")
      .bind(...query.values, ...(query.until ? [query.until] : []))
      .first<Record<string, Count>>();
    const { results: rows } = await db
      .prepare(
        query.cte +
          ` SELECT * FROM report_rows ORDER BY sortAt ${direction},rowKey ${direction} LIMIT ? OFFSET ?`,
      )
      .bind(...query.values, size, offset)
      .all<ReportRow>();
    return { page, size, total: Number(summary?.total ?? 0), summary, rows };
  });
}

function csvValue(row: ReportRow, key: string, query: Definition) {
  if (key === "completed") return row.completed ? "Completed" : "Incomplete";
  if (key === "method")
    return row.method === "manual"
      ? "Bank transfer / manual"
      : "Online / Paystack";
  if (query.kobo?.includes(key)) return (Number(row[key]) / 100).toFixed(2);
  return row[key];
}

export async function exportReport(kind: ReportKind, params: URLSearchParams) {
  const query = await definition(kind, params);
  const encoder = new TextEncoder();
  const iterator = csvChunks(query, recordDirection(params));
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const item = await iterator.next();
        if (item.done) controller.close();
        else controller.enqueue(encoder.encode(item.value));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return(undefined);
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="fedmoga-' + kind + '.csv"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function* csvChunks(query: Definition, direction: "ASC" | "DESC") {
  await ensureDatabase();
  const connection = await getPool().getConnection();
  try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query(
      "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY",
    );
    const db = database(connection);
    const count =
      direction === "DESC"
        ? await db
            .prepare(query.cte + " SELECT COUNT(*) AS n FROM report_rows")
            .bind(...query.values)
            .first<{ n: number }>()
        : null;
    const total = Number(count?.n ?? 0);
    const compare = direction === "ASC" ? ">" : "<";
    yield "\uFEFF" + csvLine([...query.headings, "S/N"]) + "\r\n";
    let index = 0;
    let cursor: ReportRow | undefined;
    for (;;) {
      const cursorFilter = cursor
        ? ` WHERE (sortAt${compare}? OR (sortAt=? AND rowKey${compare}?))`
        : "";
      const { results } = await db
        .prepare(
          query.cte +
            " SELECT * FROM report_rows" +
            cursorFilter +
            ` ORDER BY sortAt ${direction},rowKey ${direction} LIMIT 250`,
        )
        .bind(
          ...query.values,
          ...(cursor ? [cursor.sortAt, cursor.sortAt, cursor.rowKey] : []),
        )
        .all<ReportRow>();
      if (!results.length) break;
      yield results
        .map((row) =>
          csvLine([
            ...query.columns.map((key) => csvValue(row, key, query)),
            reportSequence(index++, total, direction.toLowerCase()),
          ]),
        )
        .join("\r\n") + "\r\n";
      cursor = results.at(-1);
      if (results.length < 250) break;
    }
  } finally {
    try {
      await connection.rollback();
    } finally {
      connection.release();
    }
  }
}
