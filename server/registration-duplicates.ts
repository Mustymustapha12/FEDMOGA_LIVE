import {
  normalizeRegistrationEmail as emailKey,
  normalizeRegistrationName as nameKey,
  normalizeRegistrationPhone as phoneKey,
} from "../app/registration-identity";
import { database, transaction } from "./database";
import { digest, HttpError } from "./security";

type Identity = { name: string; email: string; phone: string };
type Row = Identity & {
  paymentId: string;
  reference: string;
  paymentStatus: string;
  paymentAt: string;
  completed: number;
  mode: string;
  externalReference: string | null;
  registrationId: string | null;
  registrationNumber: string | null;
  registeredAt: string | null;
  answers: string | null;
  memberId: string | null;
  memberName: string | null;
  memberEmail: string | null;
  memberPhone: string | null;
  memberEnabled: number | null;
};
type Db = ReturnType<typeof database>;

function identities(row: Row, includeMember = true) {
  let form: Record<string, unknown> | null = null;
  try {
    if (row.answers) form = JSON.parse(row.answers);
  } catch {
    // Legacy form snapshots may be unreadable. Payment and member contacts still apply.
  }
  const set = (keys: string[]) => new Set(keys.filter(Boolean));
  return {
    emails: set([
      emailKey(row.email),
      includeMember ? emailKey(row.memberEmail) : "",
      emailKey(form?.email),
    ]),
    phones: set([
      phoneKey(row.phone),
      includeMember ? phoneKey(row.memberPhone) : "",
      phoneKey(form?.phone),
    ]),
    names: set([
      nameKey(row.name),
      includeMember ? nameKey(row.memberName) : "",
      nameKey(form?.fullName),
    ]),
    birthDate: typeof form?.dob === "string" ? form.dob.trim() : "",
    year:
      typeof form?.year === "string" || typeof form?.year === "number"
        ? String(form.year).trim()
        : "",
  };
}

async function rows(db: Db, mode: string, paymentIds?: [string, string]) {
  return (
    await db
      .prepare(
        `
      SELECT p.id AS paymentId, p.reference, p.status AS paymentStatus, p.created_at AS paymentAt,
             p.completed, p.mode, p.full_name AS name, p.email, p.phone, a.external_reference AS externalReference,
             r.id AS registrationId, r.number AS registrationNumber, r.created_at AS registeredAt, r.answers,
             m.id AS memberId, m.name AS memberName, m.email AS memberEmail, m.phone AS memberPhone, m.enabled AS memberEnabled
      FROM payments p
      LEFT JOIN manual_payments a ON a.payment_id=p.id
      LEFT JOIN registrations r ON r.payment_id=p.id
      LEFT JOIN members m ON m.registration_id=r.id
      WHERE p.mode=?${paymentIds ? " AND p.id IN (?,?)" : ""}
      ORDER BY r.id IS NULL, COALESCE(r.created_at, p.created_at), p.id`,
      )
      .bind(mode, ...(paymentIds ?? []))
      .all<Row>()
  ).results;
}

export function registrationTransaction<T>(work: (db: Db) => Promise<T>) {
  // Acquire before starting the transaction, so candidate reads include the prior writer's commit.
  const lock =
    "fedmoga:registration:" + digest(process.env.DB_NAME || "").slice(0, 32);
  return transaction(work, lock);
}

export async function assertRegistrationAvailable(
  db: Db,
  mode: string,
  identity: Identity,
  completingPaymentId?: string,
) {
  const email = emailKey(identity.email);
  const phone = phoneKey(identity.phone);
  const name = nameKey(identity.name);
  const { results: members } = await db
    .prepare("SELECT name,email,phone FROM members WHERE mode=?")
    .bind(mode)
    .all<Identity>();
  const memberMatch = members.some(
    (member) =>
      (email && emailKey(member.email) === email) ||
      (phone &&
        name &&
        phoneKey(member.phone) === phone &&
        nameKey(member.name) === name),
  );
  const matches = memberMatch
    ? []
    : (await rows(db, mode)).filter((row) => {
        if (row.paymentId === completingPaymentId) return false;
        const existing = identities(row, false);
        // An email is also the member sign-in identifier. A shared phone alone is insufficient.
        return (
          (email && existing.emails.has(email)) ||
          (phone &&
            name &&
            existing.phones.has(phone) &&
            existing.names.has(name))
        );
      });
  if (memberMatch || matches.some((row) => row.registrationId || row.completed))
    throw new HttpError(
      "These details match an existing registration or member account. Sign in or contact FEDMOGA if the contact details belong to someone else.",
      409,
    );
  if (completingPaymentId) return;
  if (matches.some((row) => row.paymentStatus === "SUCCESS"))
    throw new HttpError(
      "A payment may already be recorded for these details. Use your original payment reference to verify and continue, or contact FEDMOGA. Do not pay again.",
      409,
    );
  if (matches.some((row) => row.paymentStatus === "PENDING"))
    throw new HttpError(
      "A checkout may already exist for these details. Use your original checkout or payment reference, or contact FEDMOGA before trying to pay again.",
      409,
    );
}

const outcomes = ["same_person", "different_people", "uncertain"] as const;
type Outcome = (typeof outcomes)[number];
type Reason = { kind: "email" | "phone" | "birthDate" | "year"; value: string };

function keys(row: Row): Reason[] {
  const identity = identities(row);
  const contacts: Reason[] = [
    ...Array.from(identity.emails, (value) => ({
      kind: "email" as const,
      value,
    })),
    ...Array.from(identity.phones, (value) => ({
      kind: "phone" as const,
      value,
    })),
  ];
  for (const name of identity.names) {
    if (identity.birthDate)
      contacts.push({
        kind: "birthDate",
        value: name + "\n" + identity.birthDate,
      });
    if (identity.year)
      contacts.push({ kind: "year", value: name + "\n" + identity.year });
  }
  return contacts;
}

const pairKey = (a: string, b: string) => digest([a, b].sort().join("\n"));
const reasonKey = (reason: Reason) => reason.kind + ":" + reason.value;

function matchingReasons(first: Row, second: Row) {
  const existing = new Set(keys(first).map(reasonKey));
  return keys(second).filter((reason) => existing.has(reasonKey(reason)));
}

function record(row: Row) {
  return {
    paymentId: row.paymentId,
    name: row.name,
    email: row.email,
    phone: row.phone,
    reference: row.externalReference || row.reference,
    method: row.externalReference
      ? "Bank transfer / manual approval"
      : "Online / Paystack",
    paymentStatus: row.paymentStatus,
    paymentAt: row.paymentAt,
    completed: !!row.completed || !!row.registrationId,
    registrationId: row.registrationId,
    registrationNumber: row.registrationNumber,
    registeredAt: row.registeredAt,
    member: row.memberId
      ? {
          id: row.memberId,
          email: row.memberEmail,
          enabled: !!row.memberEnabled,
        }
      : null,
  };
}

const outcomeActions = outcomes.map(
  (outcome) => "registration.duplicate." + outcome,
);
const actionPrefix = "registration.duplicate.";

export async function duplicateReview(mode: string, page: number) {
  const db = database();
  const records = await rows(db, mode);
  const earliest = new Map<string, Row>();
  const pairs = new Map<
    string,
    { id: string; first: Row; second: Row; reasons: Reason[] }
  >();
  // Each matching value uses its earliest row as the anchor, avoiding a quadratic number of pairs for shared phones.
  for (const current of records) {
    for (const reason of keys(current)) {
      const key = reasonKey(reason);
      const first = earliest.get(key);
      if (!first) {
        earliest.set(key, current);
        continue;
      }
      if (first.paymentId === current.paymentId) continue;
      const id = pairKey(first.paymentId, current.paymentId);
      if (!pairs.has(id))
        pairs.set(id, {
          id,
          first,
          second: current,
          reasons: matchingReasons(first, current),
        });
    }
  }
  const size = 25;
  const selected = [...pairs.values()].slice((page - 1) * size, page * size);
  const { results: reviews } = selected.length
    ? await db
        .prepare(
          `
        SELECT action, target, actor, created_at AS date FROM audit_logs
        WHERE action IN (?,?,?) AND target IN (${selected.map(() => "?").join(",")})
        ORDER BY created_at DESC, id DESC`,
        )
        .bind(...outcomeActions, ...selected.map((pair) => pair.id))
        .all<{ action: string; target: string; actor: string; date: string }>()
    : { results: [] };
  const latest = new Map<
    string,
    { outcome: Outcome; actor: string; date: string }
  >();
  for (const review of reviews) {
    if (!latest.has(review.target))
      latest.set(review.target, {
        outcome: review.action.slice(actionPrefix.length) as Outcome,
        actor: review.actor,
        date: review.date,
      });
  }
  return {
    page,
    total: pairs.size,
    size,
    pairs: selected.map(({ id, first, second, reasons }) => ({
      id,
      first: record(first),
      second: record(second),
      reasons: Array.from(
        new Map(
          reasons.map(({ kind, value }) => {
            const contact = kind === "email" || kind === "phone" ? value : null;
            return [kind + ":" + (contact ?? ""), { kind, value: contact }];
          }),
        ).values(),
      ),
      review: latest.get(id) ?? null,
    })),
  };
}

export async function recordDuplicateReview(
  mode: string,
  first: unknown,
  second: unknown,
  outcome: unknown,
  actor: string,
) {
  if (
    typeof first !== "string" ||
    typeof second !== "string" ||
    first === second ||
    !/^[A-Za-z0-9_-]{1,36}$/.test(first) ||
    !/^[A-Za-z0-9_-]{1,36}$/.test(second) ||
    !outcomes.some((allowed) => allowed === outcome)
  )
    throw new HttpError("Invalid duplicate review");
  const db = database();
  const records = await rows(db, mode, [first, second]);
  if (records.length !== 2 || !matchingReasons(records[0], records[1]).length)
    throw new HttpError("These records no longer have a reliable match", 404);
  await db
    .prepare(
      "INSERT INTO audit_logs(id,actor,action,target,created_at) VALUES(?,?,?,?,?)",
    )
    .bind(
      crypto.randomUUID(),
      actor,
      actionPrefix + outcome,
      pairKey(first, second),
      new Date().toISOString(),
    )
    .run();
}

export type DuplicateReview = Awaited<ReturnType<typeof duplicateReview>>;
