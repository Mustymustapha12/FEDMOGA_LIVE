import type { Admin } from "./auth";
import { lockAdminAccounts } from "./account-lifecycle";
import { activeRecord, type RecycleKind } from "./active-records";
import { audit, database } from "./database";
import { paging } from "./membership-admin";
import { registrationTransaction } from "./registration-duplicates";
import { HttpError } from "./security";

type Db = ReturnType<typeof database>;
type Item = {
  id: string;
  label: string;
  [key: string]: string | number | null;
};
const sources = {
  registration:
    "SELECT id,number AS label,payment_id,answers,created_at FROM registrations",
  member:
    "SELECT id,email AS label,registration_id,name,email,phone,mode,enabled,preferred_plan,paid_until,created_at FROM members",
  payment:
    "SELECT id,reference AS label,full_name,email,phone,mode,amount_kobo,status,created_at,paid_at,(SELECT external_reference FROM manual_payments WHERE payment_id=payments.id) AS bank_reference,(SELECT approved_by FROM manual_payments WHERE payment_id=payments.id) AS approved_by,(SELECT approved_at FROM manual_payments WHERE payment_id=payments.id) AS approved_at FROM payments",
  dues: "SELECT id,reference AS label,member_id,external_reference,plan,amount_kobo,charged_kobo,mode,source,status,period_start,period_end,approved_by,created_at,paid_at FROM dues_payments",
  transfer:
    "SELECT id,external_reference AS label,mode,name,email,phone,amount_kobo,reported_date,submitted_by,created_at,approved_payment_id FROM bank_transfer_submissions",
  admin: "SELECT id,email AS label,role,active,created_at FROM admins",
} satisfies Record<RecycleKind, string>;

function selectedKind(kind: unknown): kind is RecycleKind {
  return typeof kind === "string" && Object.hasOwn(sources, kind);
}

function validId(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{1,36}$/.test(id);
}

function permit(actor: Admin, kind: RecycleKind) {
  if (kind === "admin" && actor.role !== "SUPER_ADMIN")
    throw new HttpError(
      "Only Super Admin can archive or restore administrator accounts.",
      403,
    );
}

async function select(db: Db, kind: RecycleKind, id: string) {
  return db
    .prepare(sources[kind] + " WHERE id=? FOR UPDATE")
    .bind(id)
    .first<Item>();
}

async function save(db: Db, batch: string, kind: RecycleKind, item: Item) {
  await db
    .prepare(
      "INSERT INTO recycle_records(batch_id,kind,source_id,snapshot) VALUES(?,?,?,?)",
    )
    .bind(batch, kind, item.id, JSON.stringify(item))
    .run();
}

async function revokeMember(db: Db, id: string, at: string) {
  await db
    .prepare("UPDATE members SET auth_version=auth_version+1 WHERE id=?")
    .bind(id)
    .run();
  await db
    .prepare("DELETE FROM member_sessions WHERE member_id=?")
    .bind(id)
    .run();
  await db
    .prepare(
      "UPDATE member_tokens SET used_at=? WHERE member_id=? AND used_at IS NULL",
    )
    .bind(at, id)
    .run();
}

export async function archiveEntry(
  actor: Admin,
  input: Record<string, unknown>,
) {
  const { kind, id, confirmed } = input;
  if (!selectedKind(kind) || !validId(id) || confirmed !== true)
    throw new HttpError("Confirm the selected entry to delete it.");
  permit(actor, kind);
  return registrationTransaction(async (db) => {
    const admins = await lockAdminAccounts(db, actor);
    const item = await select(db, kind, id);
    if (!item) throw new HttpError("Entry not found.", 404);
    if (
      !(await db
        .prepare("SELECT 1 AS visible WHERE " + activeRecord(kind, "?"))
        .bind(id)
        .first())
    )
      throw new HttpError("Entry is already in the recycle bin.", 409);
    if (kind === "admin") {
      if (id === actor.id)
        throw new HttpError("You cannot delete your own account.", 403);
      const activeAdmins = await db
        .prepare(
          "SELECT id FROM admins WHERE active=1 AND role='SUPER_ADMIN' AND " +
            activeRecord("admin", "admins.id"),
        )
        .all<{ id: string }>();
      if (
        activeAdmins.results.length <= 1 &&
        activeAdmins.results.some((row) => row.id === id)
      )
        throw new HttpError(
          "The last active Super Admin must remain active.",
          409,
        );
      if (!admins.some((row) => row.id === id))
        throw new HttpError("Administrator account not found.", 404);
    }

    const batch = crypto.randomUUID(),
      at = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO recycle_batches(id,kind,source_id,label,actor,archived_at) VALUES(?,?,?,?,?,?)",
      )
      .bind(batch, kind, id, item.label, actor.email, at)
      .run();
    await save(db, batch, kind, item);

    if (kind === "registration" || kind === "member") {
      const registrationId =
        kind === "registration" ? item.id : String(item.registration_id);
      const registration =
        kind === "registration"
          ? item
          : await select(db, "registration", registrationId);
      const member =
        kind === "member"
          ? item
          : await db
              .prepare(sources.member + " WHERE registration_id=? FOR UPDATE")
              .bind(registrationId)
              .first<Item>();
      if (registration && kind !== "registration")
        await save(db, batch, "registration", registration);
      if (registration) {
        const payment = await select(
          db,
          "payment",
          String(registration.payment_id),
        );
        if (payment) await save(db, batch, "payment", payment);
      }
      if (member) {
        if (String(member.email).toLowerCase() === actor.email.toLowerCase())
          throw new HttpError(
            "You cannot delete an account using your own sign-in email.",
            403,
          );
        if (kind !== "member") await save(db, batch, "member", member);
        const { results: dues } = await db
          .prepare(sources.dues + " WHERE member_id=? FOR UPDATE")
          .bind(member.id)
          .all<Item>();
        for (const row of dues) await save(db, batch, "dues", row);
        await revokeMember(db, member.id, at);
      }
    }
    if (kind === "admin") {
      await db
        .prepare("UPDATE admins SET auth_version=auth_version+1 WHERE id=?")
        .bind(id)
        .run();
      await db.prepare("DELETE FROM sessions WHERE admin_id=?").bind(id).run();
    }
    await audit(
      actor.email,
      "recycle.archive",
      kind + ":" + id + ":" + batch,
      db,
    );
    return { id: batch };
  });
}

function batchScope(actor: Admin) {
  return actor.role === "SUPER_ADMIN"
    ? "restored_at IS NULL"
    : "restored_at IS NULL AND kind<>'admin'";
}

export async function recyclePage(actor: Admin, params: URLSearchParams) {
  const { page, size, offset } = paging(params);
  const scope = batchScope(actor);
  const direction = params.get("direction") === "desc" ? "DESC" : "ASC";
  const db = database();
  const total = await db
    .prepare("SELECT COUNT(*) AS n FROM recycle_batches WHERE " + scope)
    .first<{ n: number }>();
  const { results: rows } = await db
    .prepare(
      `SELECT b.id,b.kind,b.label,b.actor,b.archived_at AS archivedAt,
      (SELECT COUNT(*) FROM recycle_records r WHERE r.batch_id=b.id) AS records
     FROM recycle_batches b WHERE ${scope} ORDER BY archived_at ${direction},id ${direction} LIMIT ? OFFSET ?`,
    )
    .bind(size, offset)
    .all<{
      id: string;
      kind: RecycleKind;
      label: string;
      actor: string;
      archivedAt: string;
      records: number;
    }>();
  return { page, size, total: Number(total?.n ?? 0), rows };
}

export async function restoreEntry(
  actor: Admin,
  input: Record<string, unknown>,
) {
  const { id, confirmed } = input;
  if (!validId(id) || confirmed !== true)
    throw new HttpError("Confirm the selected entry to restore it.");
  return registrationTransaction(async (db) => {
    await lockAdminAccounts(db, actor);
    const row = await db
      .prepare(
        "SELECT kind,source_id AS source FROM recycle_batches WHERE id=? AND restored_at IS NULL FOR UPDATE",
      )
      .bind(id)
      .first<{ kind: RecycleKind; source: string }>();
    if (!row) throw new HttpError("Recycle bin entry not found.", 404);
    permit(actor, row.kind);
    await db
      .prepare(
        "UPDATE recycle_batches SET restored_at=?,restored_by=? WHERE id=?",
      )
      .bind(new Date().toISOString(), actor.email, id)
      .run();
    await db
      .prepare("UPDATE recycle_records SET active=0 WHERE batch_id=?")
      .bind(id)
      .run();
    await audit(
      actor.email,
      "recycle.restore",
      row.kind + ":" + row.source + ":" + id,
      db,
    );
    return { id };
  });
}

export async function recycleDetails(actor: Admin, id: string) {
  if (!validId(id)) throw new HttpError("Invalid recycle bin entry.");
  const db = database();
  const batch = await db
    .prepare(
      "SELECT id,kind,label,actor,archived_at AS archivedAt FROM recycle_batches WHERE id=? AND restored_at IS NULL",
    )
    .bind(id)
    .first<{
      id: string;
      kind: RecycleKind;
      label: string;
      actor: string;
      archivedAt: string;
    }>();
  if (!batch) throw new HttpError("Recycle bin entry not found.", 404);
  permit(actor, batch.kind);
  const { results } = await db
    .prepare(
      "SELECT kind,source_id AS sourceId,snapshot FROM recycle_records WHERE batch_id=? AND active=1 ORDER BY kind,source_id",
    )
    .bind(id)
    .all<{ kind: RecycleKind; sourceId: string; snapshot: string }>();
  return {
    ...batch,
    records: results.map((row) => ({
      kind: row.kind,
      sourceId: row.sourceId,
      details: JSON.parse(row.snapshot) as Item,
    })),
  };
}

export async function assertTrialPaymentMayBePurged(db: Db, id: string) {
  const archive = await db
    .prepare(
      `SELECT 1 AS archived FROM recycle_records rec
    LEFT JOIN registrations r ON r.payment_id=?
    LEFT JOIN members m ON m.registration_id=r.id
    LEFT JOIN dues_payments d ON d.member_id=m.id
    LEFT JOIN bank_transfer_submissions t ON t.approved_payment_id=?
    WHERE (rec.kind='payment' AND rec.source_id=?)
       OR (rec.kind='registration' AND rec.source_id=r.id)
       OR (rec.kind='member' AND rec.source_id=m.id)
       OR (rec.kind='dues' AND rec.source_id=d.id)
       OR (rec.kind='transfer' AND rec.source_id=t.id)
    LIMIT 1`,
    )
    .bind(id, id, id)
    .first();
  if (archive)
    throw new HttpError(
      "Test cleanup cannot purge records with recycle bin history.",
      409,
    );
}
