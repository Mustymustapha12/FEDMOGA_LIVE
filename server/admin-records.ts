import { activeTable } from "./active-records";
import { database } from "./database";
import { duesConfig } from "./dues";
import { membershipStatus, today, validPlan } from "./calendar";
import { registrationConsolidation } from "./registration-duplicates";
import { HttpError } from "./security";

type RegistrationPayment = {
  id: string;
  name: string;
  email: string;
  phone: string;
  mode: string;
  amount: number;
  status: string;
  completed: number;
  createdAt: string;
  paidAt: string | null;
  reference: string;
  externalReference: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
};

type RegistrationRecord = RegistrationPayment & {
  registrationId: string | null;
  number: string | null;
  registeredAt: string | null;
  answers: string | null;
};

const registrationSelect = `
  SELECT p.id, p.full_name AS name, p.email, p.phone, p.mode, p.amount,
         p.status, p.completed, p.created_at AS createdAt, p.paid_at AS paidAt,
         p.reference, a.external_reference AS externalReference,
         a.approved_by AS approvedBy, a.approved_at AS approvedAt,
         r.id AS registrationId, r.number, r.created_at AS registeredAt, r.answers
  FROM ${activeTable("payment")} p
  LEFT JOIN ${activeTable("registration")} r ON r.payment_id=p.id
  LEFT JOIN manual_payments a ON a.payment_id=p.id`;

export function recordId(value: string | null) {
  if (!value || !/^[A-Za-z0-9_-]{1,36}$/.test(value))
    throw new HttpError("Invalid record ID");
  return value;
}

export async function registrationDetail(
  key: { registrationId: string } | { paymentId: string },
) {
  const db = database();
  const lookup =
    "registrationId" in key
      ? db
          .prepare(registrationSelect + " WHERE r.id=?")
          .bind(key.registrationId)
      : db.prepare(registrationSelect + " WHERE p.id=?").bind(key.paymentId);
  const record = await lookup.first<RegistrationRecord>();
  if (!record) throw new HttpError("Registration or payment not found", 404);

  // Payment attempts have no parent registration key. Show only unlinked attempts
  // with the same recorded identity and mode, separately from the confirmed link.
  const matchingAttempts =
    record.name.trim() && record.email.trim() && record.phone.trim()
      ? (
          await db
            .prepare(
              `
              SELECT p.id, p.full_name AS name, p.email, p.phone, p.mode, p.amount,
                     p.status, p.completed, p.created_at AS createdAt, p.paid_at AS paidAt,
                     p.reference, a.external_reference AS externalReference,
                     a.approved_by AS approvedBy, a.approved_at AS approvedAt
              FROM ${activeTable("payment")} p
              LEFT JOIN ${activeTable("registration")} r ON r.payment_id=p.id
              LEFT JOIN manual_payments a ON a.payment_id=p.id
              WHERE p.id<>? AND p.mode=? AND r.id IS NULL AND p.completed=0
                AND CAST(LOWER(TRIM(p.email)) AS BINARY)=CAST(LOWER(TRIM(?)) AS BINARY)
                AND CAST(LOWER(TRIM(p.full_name)) AS BINARY)=CAST(LOWER(TRIM(?)) AS BINARY)
                AND CAST(TRIM(p.phone) AS BINARY)=CAST(TRIM(?) AS BINARY)
              ORDER BY p.created_at DESC, p.id DESC`,
            )
            .bind(
              record.id,
              record.mode,
              record.email,
              record.name,
              record.phone,
            )
            .all<RegistrationPayment>()
        ).results
      : [];
  return {
    record,
    matchingAttempts,
    consolidation: await registrationConsolidation(record.id, record.mode),
  };
}

type DuesHistoryEntry = {
  id: string;
  reference: string;
  externalReference: string | null;
  plan: string;
  feeKobo: number | string;
  chargedKobo: number | string | null;
  source: string;
  mode: string;
  status: string;
  periodStart: string | null;
  periodEnd: string | null;
  approvedBy: string | null;
  createdAt: string;
  paidAt: string | null;
};

type MemberRecord = {
  id: string;
  registrationId: string;
  name: string;
  email: string;
  phone: string;
  mode: string;
  enabled: number;
  emailVerified: number;
  preferredPlan: string;
  paidUntil: string | null;
  createdAt: string;
};

export async function memberDetail(id: string) {
  const db = database();
  const member = await db
    .prepare(
      `SELECT id, registration_id AS registrationId, name, email, phone, mode,
                     enabled, email_verified_at IS NOT NULL AS emailVerified,
                     preferred_plan AS preferredPlan, paid_until AS paidUntil,
                     created_at AS createdAt
              FROM ${activeTable("member")} members WHERE id=?`,
    )
    .bind(id)
    .first<MemberRecord>();
  if (!member) throw new HttpError("Member not found", 404);

  const [registration, config, history] = await Promise.all([
    registrationDetail({ registrationId: member.registrationId }).catch(
      (error) => {
        if (error instanceof HttpError && error.status === 404) return null;
        throw error;
      },
    ),
    duesConfig(),
    db
      .prepare(
        `SELECT id, reference, external_reference AS externalReference, plan,
                       amount_kobo AS feeKobo, charged_kobo AS chargedKobo, source, mode, status,
                       period_start AS periodStart, period_end AS periodEnd,
                       approved_by AS approvedBy, created_at AS createdAt, paid_at AS paidAt
                FROM ${activeTable("dues")} dues_payments WHERE member_id=? ORDER BY created_at DESC, id DESC`,
      )
      .bind(id)
      .all<DuesHistoryEntry>(),
  ]);
  const date = today();
  const status = membershipStatus(
    member.paidUntil,
    member.createdAt,
    member.enabled,
    config.graceDays,
    date,
    config.startsOn,
  );
  const plan = validPlan(member.preferredPlan)
    ? member.preferredPlan
    : "monthly";
  const outstanding =
    member.enabled && status !== "active" ? config.prices[plan] : 0;
  const modeHistory = history.results.filter(
    (payment) => payment.mode === member.mode,
  );
  const amountPaid =
    modeHistory.reduce(
      (total, payment) =>
        total + (payment.status === "SUCCESS" ? Number(payment.feeKobo) : 0),
      0,
    ) / 100;
  const pendingPayments = modeHistory.filter(
    (payment) => payment.status === "PENDING",
  ).length;
  const currentPeriod = modeHistory.find(
    (payment) =>
      payment.status === "SUCCESS" &&
      payment.periodStart !== null &&
      payment.periodEnd !== null &&
      payment.periodStart <= date &&
      payment.periodEnd >= date,
  );
  return {
    member,
    registration,
    status,
    plan,
    outstanding,
    amountPaid,
    pendingPayments,
    currentPeriod: currentPeriod
      ? {
          start: currentPeriod.periodStart,
          end: currentPeriod.periodEnd,
          plan: currentPeriod.plan,
        }
      : null,
    dues: history.results,
  };
}

export type RegistrationDetail = Awaited<ReturnType<typeof registrationDetail>>;
export type MemberDetail = Awaited<ReturnType<typeof memberDetail>>;
