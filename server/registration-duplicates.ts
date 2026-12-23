import { activeRecord, activeTable } from "./active-records";
import {
  normalizeRegistrationEmail as emailKey,
  normalizeRegistrationName as nameKey,
  normalizeRegistrationPhone as phoneKey,
} from "../app/registration-identity";
import { audit, database, transaction } from "./database";
import { digest, HttpError, validEmail } from "./security";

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

async function rows(
  db: Db,
  mode: string,
  paymentIds?: [string, string],
  visible = false,
) {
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
      WHERE p.mode=?${paymentIds ? " AND p.id IN (?,?)" : ""}${visible ? " AND " + activeRecord("payment", "p.id") : ""}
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

type Profile = Record<string, string | boolean>;
function profileFields(row: Row): Profile {
  let submitted: unknown;
  try {
    submitted = JSON.parse(row.answers || "{}");
  } catch {
    submitted = {};
  }
  return {
    ...Object.fromEntries(
      Object.entries(
        submitted && typeof submitted === "object" ? submitted : {},
      ).filter(
        ([key, value]) =>
          /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(key) &&
          key !== "constructor" &&
          (typeof value === "string" || typeof value === "boolean"),
      ),
    ),
    fullName: row.name.trim() || row.memberName?.trim() || "",
    email: emailKey(row.email) || emailKey(row.memberEmail),
    phone: phoneKey(row.phone) || phoneKey(row.memberPhone) || "",
  };
}

type Group = { primary: string; profile: Profile; actor: string; date: string };
async function linkedGroups(db: Db, ids: string[]) {
  const groups = new Map<string, Group>();
  if (!ids.length) return groups;
  const { results } = await db
    .prepare(
      `SELECT l.payment_id AS source,p.payment_id AS id,p.profile_json AS profile,p.actor,p.updated_at AS date
     FROM registration_consolidations l JOIN registration_consolidations p
       ON p.payment_id=l.primary_payment_id WHERE ${activeRecord("payment", "p.payment_id")} AND l.payment_id IN (${ids.map(() => "?").join(",")})`,
    )
    .bind(...ids)
    .all<{
      source: string;
      id: string;
      profile: string;
      actor: string;
      date: string;
    }>();
  for (const row of results)
    groups.set(row.source, {
      primary: row.id,
      profile: JSON.parse(row.profile),
      actor: row.actor,
      date: row.date,
    });
  return groups;
}

async function groupIds(db: Db, primary: string) {
  const { results } = await db
    .prepare(
      "SELECT payment_id AS id FROM registration_consolidations WHERE primary_payment_id=? ORDER BY payment_id",
    )
    .bind(primary)
    .all<{ id: string }>();
  return results.map(({ id }) => id);
}

export async function registrationConsolidation(
  paymentId: string,
  mode: string,
) {
  const db = database();
  const group = (await linkedGroups(db, [paymentId])).get(paymentId);
  if (!group) return null;
  const { results } = await db
    .prepare(
      `SELECT p.id AS paymentId,p.full_name AS name,p.status AS paymentStatus,
            COALESCE(a.external_reference,p.reference) AS reference,r.number AS registrationNumber,m.id AS memberId
       FROM registration_consolidations l JOIN ${activeTable("payment")} p ON p.id=l.payment_id
       LEFT JOIN manual_payments a ON a.payment_id=p.id
       LEFT JOIN registrations r ON r.payment_id=p.id LEFT JOIN members m ON m.registration_id=r.id
       WHERE l.primary_payment_id=? AND p.mode=?
       ORDER BY (p.id=?) DESC,p.created_at,p.id`,
    )
    .bind(group.primary, mode, group.primary)
    .all<{
      paymentId: string;
      name: string;
      paymentStatus: string;
      reference: string;
      registrationNumber: string | null;
      memberId: string | null;
    }>();
  return { ...group, sources: results };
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
  const records = await rows(db, mode, undefined, true);
  const byId = new Map(records.map((row) => [row.paymentId, row]));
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
  const candidates = [...pairs.values()];
  const reviews: {
    action: string;
    target: string;
    actor: string;
    date: string;
  }[] = [];
  for (let offset = 0; offset < candidates.length; offset += 250) {
    const ids = candidates.slice(offset, offset + 250).map((pair) => pair.id);
    const { results } = await db
      .prepare(
        `SELECT action,target,actor,created_at AS date FROM audit_logs
      WHERE action IN (?,?,?) AND target IN (${ids.map(() => "?").join(",")})
      ORDER BY created_at DESC,id DESC`,
      )
      .bind(...outcomeActions, ...ids)
      .all<{ action: string; target: string; actor: string; date: string }>();
    reviews.push(...results);
  }
  const latest = new Map<
    string,
    { outcome: Outcome; actor: string; date: string }
  >();
  for (const review of reviews)
    if (!latest.has(review.target))
      latest.set(review.target, {
        outcome: review.action.slice(actionPrefix.length) as Outcome,
        actor: review.actor,
        date: review.date,
      });
  const groups = await linkedGroups(
    db,
    records.map((row) => row.paymentId),
  );
  const parents = new Map<string, string>();
  function cluster(id: string) {
    let root = id;
    while (parents.has(root)) root = parents.get(root)!;
    while (id !== root) {
      const next = parents.get(id)!;
      parents.set(id, root);
      id = next;
    }
    return root;
  }
  const canonical = (id: string) => groups.get(id)?.primary ?? id;
  const unresolved = candidates.filter(
    ({ id, first, second }) =>
      !latest.has(id) &&
      canonical(first.paymentId) !== canonical(second.paymentId),
  );
  for (const { first, second } of unresolved) {
    const a = cluster(canonical(first.paymentId)),
      b = cluster(canonical(second.paymentId));
    if (a !== b) parents.set(b, a);
  }
  const pending = new Map<
    string,
    { pair: (typeof candidates)[number]; members: Set<string> }
  >();
  for (const pair of unresolved) {
    const a = canonical(pair.first.paymentId),
      b = canonical(pair.second.paymentId);
    const key = cluster(a);
    const group = pending.get(key) ?? { pair, members: new Set<string>() };
    group.members.add(a).add(b);
    pending.set(key, group);
  }
  const selected = [...pending.values()].slice((page - 1) * size, page * size);
  return {
    page,
    total: pending.size,
    size,
    pairs: selected.map(({ pair: { id, first, second, reasons }, members }) => {
      const firstGroup = groups.get(first.paymentId) ?? null;
      const secondGroup = groups.get(second.paymentId) ?? null;
      return {
        id,
        groupSize: members.size,
        candidates: [...members].map((member) => {
          const row = byId.get(member)!;
          return {
            paymentId: row.paymentId,
            name: groups.get(member)?.profile.fullName || row.name,
          };
        }),
        first: record(first),
        second: record(second),
        reasons: Array.from(
          new Map(
            reasons.map(({ kind, value }) => {
              const contact =
                kind === "email" || kind === "phone" ? value : null;
              return [kind + ":" + (contact ?? ""), { kind, value: contact }];
            }),
          ).values(),
        ),
        review: latest.get(id) ?? null,
        fields: [
          firstGroup?.profile ?? profileFields(first),
          secondGroup?.profile ?? profileFields(second),
        ] as const,
        groups: [firstGroup, secondGroup] as const,
        history: reviews
          .filter((row) => row.target === id)
          .map((row) => ({
            outcome: row.action.slice(actionPrefix.length) as Outcome,
            actor: row.actor,
            date: row.date,
          })),
      };
    }),
  };
}

export async function recordDuplicateReview(
  mode: string,
  first: unknown,
  second: unknown,
  outcome: unknown,
  actor: string,
  merge?: {
    primary: unknown;
    fields: unknown;
    confirmed: unknown;
    expected: unknown;
  },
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

  await registrationTransaction(async (db) => {
    const records = await rows(db, mode, [first, second], true);
    if (records.length !== 2 || !matchingReasons(records[0], records[1]).length)
      throw new HttpError("These records no longer have a reliable match", 404);

    const groups = await linkedGroups(db, [first, second]);
    const a = groups.get(first);
    const b = groups.get(second);
    const target = pairKey(first, second);
    if (outcome !== "same_person") {
      if (a && b && a.primary === b.primary)
        throw new HttpError(
          "These records are already combined. Their original histories remain available.",
          409,
        );
      await audit(actor, actionPrefix + outcome, target, db);
      return;
    }
    if (
      merge?.confirmed !== true ||
      (merge.primary !== first && merge.primary !== second)
    )
      throw new HttpError("Choose the primary record and confirm the merge");
    const revision = (g?: Group) => (g ? g.primary + ":" + g.date : null);
    if (
      !Array.isArray(merge.expected) ||
      merge.expected.length !== 2 ||
      merge.expected[0] !== revision(a) ||
      merge.expected[1] !== revision(b)
    )
      throw new HttpError(
        "The combined record changed. Refresh the review before saving.",
        409,
      );
    if (
      !merge.fields ||
      typeof merge.fields !== "object" ||
      Array.isArray(merge.fields)
    )
      throw new HttpError("Choose which details to retain");

    const allowed = new Set([
      ...records.flatMap((record) => Object.keys(profileFields(record))),
      ...Object.keys(a?.profile || {}),
      ...Object.keys(b?.profile || {}),
    ]);
    const fields = Object.entries(merge.fields);
    if (
      fields.some(
        ([key, value]) =>
          !allowed.has(key) ||
          (typeof value !== "boolean" &&
            (typeof value !== "string" || value.length > 4000)),
      )
    )
      throw new HttpError("A selected profile detail is invalid");
    const profile = Object.fromEntries(fields) as Profile;
    const name =
      typeof profile.fullName === "string" ? profile.fullName.trim() : "";
    const email = emailKey(profile.email);
    const phone = typeof profile.phone === "string" ? profile.phone.trim() : "";
    if (!name || name.length > 160)
      throw new HttpError("Enter the name to show on the combined profile.");
    if (!validEmail(email))
      throw new HttpError("Enter a valid email for the combined profile.");
    if (phone && !phoneKey(phone))
      throw new HttpError(
        "Enter a valid phone number, or leave it blank if unavailable.",
      );
    Object.assign(profile, {
      fullName: name,
      email,
      phone: phoneKey(phone) || "",
    });

    const primary = merge.primary;
    const firstIds = a ? await groupIds(db, a.primary) : [first];
    const secondIds = b ? await groupIds(db, b.primary) : [second];
    const ids = [...new Set([...firstIds, ...secondIds])];
    if (!a || !b || a.primary !== b.primary) {
      const different = new Set<string>();
      for (const id of firstIds)
        for (const other of secondIds)
          if (id !== other) different.add(pairKey(id, other));
      const keys = [...different];
      for (let i = 0; i < keys.length; i += 200) {
        const batch = keys.slice(i, i + 200);
        const { results } = await db
          .prepare(
            `SELECT action,target FROM audit_logs
           WHERE action IN (?,?,?) AND target IN (${batch.map(() => "?").join(",")})
           ORDER BY created_at DESC,id DESC`,
          )
          .bind(...outcomeActions, ...batch)
          .all<{ action: string; target: string }>();
        const latest = new Map<string, string>();
        for (const row of results)
          if (!latest.has(row.target)) latest.set(row.target, row.action);
        if ([...latest.values()].includes(actionPrefix + "different_people"))
          throw new HttpError(
            "Review the conflicting Different people decision before combining these records.",
            409,
          );
      }
    }
    const now = new Date().toISOString();
    for (const id of ids) {
      const payload = id === primary ? JSON.stringify(profile) : null;
      await db
        .prepare(
          `INSERT INTO registration_consolidations(payment_id,primary_payment_id,profile_json,actor,updated_at)
         VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE primary_payment_id=VALUES(primary_payment_id),
          profile_json=VALUES(profile_json),actor=VALUES(actor),updated_at=VALUES(updated_at)`,
        )
        .bind(id, primary, payload, actor, now)
        .run();
    }
    await audit(actor, actionPrefix + outcome, target, db);
    await audit(
      actor,
      actionPrefix +
        (a && b && a.primary === b.primary
          ? "consolidation_updated"
          : "consolidated"),
      JSON.stringify({
        pair: target,
        primary,
        first,
        second,
        records: ids.length,
      }),
      db,
    );
  });
}

export type DuplicateReview = Awaited<ReturnType<typeof duplicateReview>>;
