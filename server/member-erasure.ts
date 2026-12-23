import type { Admin } from "./auth";
import { audit } from "./database";
import { HttpError } from "./security";
import { lockAdminAccounts } from "./account-lifecycle";
import { registrationTransaction } from "./registration-duplicates";

export async function eraseArchivedMember(
  actor: Admin,
  input: Record<string, unknown>,
) {
  const { id, confirmation, confirmed } = input;
  if (actor.role !== "SUPER_ADMIN")
    throw new HttpError("Super Admin access required.", 403);
  if (
    typeof id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,36}$/.test(id) ||
    typeof confirmation !== "string" ||
    confirmed !== true
  )
    throw new HttpError("Confirm the original registration number.");
  return registrationTransaction(async (db) => {
    await lockAdminAccounts(db, actor);
    const target = await db
      .prepare(
        `SELECT m.id AS memberId,r.id AS registrationId,r.number,
      p.id AS paymentId,p.amount_kobo AS registrationKobo,p.status AS paymentStatus
      FROM recycle_batches b
      JOIN members m ON ((b.kind='member' AND m.id=b.source_id) OR (b.kind='registration' AND m.registration_id=b.source_id))
      JOIN registrations r ON r.id=m.registration_id JOIN payments p ON p.id=r.payment_id
      WHERE b.id=? AND b.restored_at IS NULL FOR UPDATE`,
      )
      .bind(id)
      .first<{
        memberId: string;
        registrationId: string;
        number: string;
        paymentId: string;
        registrationKobo: number | string;
        paymentStatus: string;
      }>();
    if (!target)
      throw new HttpError(
        "Select an archived registration with a linked member account.",
        409,
      );
    if (confirmation.trim() !== target.number)
      throw new HttpError("Type the original registration number to confirm.");
    if (
      await db
        .prepare(
          "SELECT payment_id FROM registration_consolidations WHERE payment_id=? OR primary_payment_id=? LIMIT 1",
        )
        .bind(target.paymentId, target.paymentId)
        .first()
    )
      throw new HttpError(
        "This registration is linked to a consolidated profile. Review and separate the linked records before attempting removal.",
        409,
      );
    const processing = await db
      .prepare(
        "SELECT id FROM email_jobs WHERE (member_id=? OR payment_id=?) AND status='PROCESSING' AND locked_until>? LIMIT 1 FOR UPDATE",
      )
      .bind(target.memberId, target.paymentId, new Date().toISOString())
      .first();
    if (processing)
      throw new HttpError(
        "An email is being processed for this account. Retry once it finishes.",
        409,
      );
    const total = await db
      .prepare(
        "SELECT COALESCE(SUM(amount_kobo),0) AS amount FROM dues_payments WHERE member_id=? AND status='SUCCESS'",
      )
      .bind(target.memberId)
      .first<{ amount: number | string }>();
    const { results: batches } = await db
      .prepare(
        `SELECT DISTINCT record.batch_id AS id FROM recycle_records record
      WHERE (record.kind='member' AND record.source_id=?) OR (record.kind='registration' AND record.source_id=?)
      OR (record.kind='payment' AND record.source_id=?)
      OR (record.kind='dues' AND record.source_id IN (SELECT id FROM dues_payments WHERE member_id=?))
      OR (record.kind='transfer' AND record.source_id IN (SELECT id FROM bank_transfer_submissions WHERE approved_payment_id=?))`,
      )
      .bind(
        target.memberId,
        target.registrationId,
        target.paymentId,
        target.memberId,
        target.paymentId,
      )
      .all<{ id: string }>();
    const replacement = "removed-" + target.memberId + "@example.invalid";
    const paymentAddress = "removed-" + target.paymentId + "@example.invalid";
    await db
      .prepare(
        "UPDATE members SET name='Removed member',email=?,phone='',enabled=0,password_hash=NULL,email_verified_at=NULL,auth_version=auth_version+1 WHERE id=?",
      )
      .bind(replacement, target.memberId)
      .run();
    await db
      .prepare("DELETE FROM member_sessions WHERE member_id=?")
      .bind(target.memberId)
      .run();
    await db
      .prepare("DELETE FROM member_tokens WHERE member_id=?")
      .bind(target.memberId)
      .run();
    await db
      .prepare("DELETE FROM member_contacts WHERE member_id=?")
      .bind(target.memberId)
      .run();
    await db
      .prepare("UPDATE registrations SET answers='{}' WHERE id=?")
      .bind(target.registrationId)
      .run();
    await db
      .prepare(
        "UPDATE payments SET full_name='Removed member',email=?,phone='',token_hash=NULL,token_cipher=NULL,token_expires_at=NULL WHERE id=?",
      )
      .bind(paymentAddress, target.paymentId)
      .run();
    await db
      .prepare("DELETE FROM checkout_links WHERE payment_id=?")
      .bind(target.paymentId)
      .run();
    await db
      .prepare(
        "UPDATE bank_transfer_submissions SET name='Removed member',email=?,phone='' WHERE approved_payment_id=?",
      )
      .bind(paymentAddress, target.paymentId)
      .run();
    await db
      .prepare(
        "UPDATE dues_reminder_tracking SET recipient=?,member_name='Removed member',fingerprint='' WHERE member_id=?",
      )
      .bind(replacement, target.memberId)
      .run();
    await db
      .prepare(
        `UPDATE email_jobs SET payload_cipher='',last_error=NULL,locked_until=NULL,
      status=IF(status IN ('PENDING','PROCESSING','FAILED'),'SKIPPED',status) WHERE member_id=? OR payment_id=?`,
      )
      .bind(target.memberId, target.paymentId)
      .run();
    for (const batch of batches) {
      await db
        .prepare("DELETE FROM recycle_records WHERE batch_id=?")
        .bind(batch.id)
        .run();
      await db
        .prepare("DELETE FROM recycle_batches WHERE id=?")
        .bind(batch.id)
        .run();
    }
    const at = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO member_erasures(member_id,registration_id,payment_id,erased_at,registration_kobo,dues_kobo) VALUES(?,?,?,?,?,?)",
      )
      .bind(
        target.memberId,
        target.registrationId,
        target.paymentId,
        at,
        target.paymentStatus === "SUCCESS" ? target.registrationKobo : 0,
        total?.amount ?? 0,
      )
      .run();
    await audit(
      actor.email,
      "member.personal_data.erased",
      JSON.stringify({
        memberId: target.memberId,
        registrationId: target.registrationId,
        paymentId: target.paymentId,
        registrationKobo:
          target.paymentStatus === "SUCCESS" ? target.registrationKobo : 0,
        duesKobo: total?.amount ?? 0,
      }),
      db,
    );
    return {
      message:
        "Personal data permanently removed. Financial records and audit history were retained.",
    };
  });
}
