import { activeRecord, activeTable } from "./active-records";
import { database, transaction } from "./database";
import { encryptToken, decryptToken, setting } from "../app/lib";
import { MailDeliveryError, sendEmail } from "./email";
import { appOrigin } from "./security";
import { duesConfig } from "./dues";
import {
  eligibleReminder,
  reminderMemberFields,
  reminderPrefix,
  type ReminderMember,
} from "./dues-reminder-policy";
import { type Mail } from "./mail-branding";
export { brandedMail, escapeHtml } from "./mail-branding";
export async function enqueueMail(
  key: string,
  mail: Mail,
  db = database(),
  memberId: string | null = null,
  paymentId: string | null = null,
) {
  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT IGNORE INTO email_jobs(id,dedupe_key,member_id,payment_id,payload_cipher,available_at,created_at) VALUES(?,?,?,?,?,?,?)",
    )
    .bind(
      crypto.randomUUID(),
      key,
      memberId,
      paymentId,
      await encryptToken(JSON.stringify(mail)),
      now,
      now,
    )
    .run();
}
async function reminderStillEligible(key: string) {
  const db = database();
  const tracked = await db
    .prepare(
      "SELECT member_id,mode,fingerprint FROM dues_reminder_tracking WHERE dedupe_key=?",
    )
    .bind(key)
    .first<{ member_id: string; mode: string; fingerprint: string }>();
  if (!tracked || tracked.mode !== (await setting("paystack_mode", "test")))
    return false;
  const member = await db
    .prepare(
      `SELECT ${reminderMemberFields} FROM ${activeTable("member")} members WHERE id=? AND mode=?`,
    )
    .bind(tracked.member_id, tracked.mode)
    .first<ReminderMember>();
  return (
    !!member &&
    eligibleReminder(member, await duesConfig())?.fingerprint ===
      tracked.fingerprint
  );
}

export async function processMailJobs(limit = 5) {
  const counts = { sent: 0, failed: 0 };
  for (let i = 0; i < Math.min(limit, 10); i++) {
    const job = await transaction(async (db) => {
      const now = new Date().toISOString();
      const row = await db
        .prepare(
          `SELECT id,dedupe_key,payload_cipher,status,attempts FROM email_jobs WHERE available_at<=? AND (status='PENDING' OR (status='PROCESSING' AND locked_until<=?)) AND ${activeRecord("member", "email_jobs.member_id")} AND ${activeRecord("payment", "email_jobs.payment_id")} ORDER BY created_at LIMIT 1 FOR UPDATE`,
        )
        .bind(now, now)
        .first<{
          id: string;
          dedupe_key: string;
          payload_cipher: string;
          status: string;
          attempts: number;
        }>();
      if (!row) return null;
      const reminder = row.dedupe_key.startsWith(reminderPrefix);
      if (
        row.dedupe_key.startsWith("admin-dues:") ||
        row.dedupe_key.startsWith("dues-reminder:")
      ) {
        await db
          .prepare(
            "UPDATE email_jobs SET status='SKIPPED',locked_until=NULL,last_error=? WHERE id=?",
          )
          .bind("Legacy reminder requires a new eligibility preview.", row.id)
          .run();
        return { skip: true } as const;
      }
      if (reminder && row.status === "PROCESSING") {
        await db
          .prepare(
            "UPDATE email_jobs SET status='UNCERTAIN',locked_until=NULL,last_error=? WHERE id=?",
          )
          .bind(
            "Prior SMTP attempt did not finish recording its outcome. No automatic retry.",
            row.id,
          )
          .run();
        return { skip: true } as const;
      }
      await db
        .prepare(
          "UPDATE email_jobs SET status='PROCESSING',locked_until=?,attempts=attempts+1 WHERE id=?",
        )
        .bind(new Date(Date.now() + 5 * 60000).toISOString(), row.id)
        .run();
      return { skip: false, reminder, ...row } as const;
    });
    if (!job) break;
    if (job.skip) continue;
    const db = database();
    const finish = async (
      status: string,
      reason: string | null,
      next: string | null = null,
    ) => {
      await db
        .prepare(
          `UPDATE email_jobs SET status=?,last_error=?,locked_until=NULL,
        available_at=COALESCE(?,available_at),sent_at=CASE WHEN ?='SENT' THEN ? ELSE sent_at END
        WHERE id=? AND status='PROCESSING' AND attempts=?`,
        )
        .bind(
          status,
          reason,
          next,
          status,
          new Date().toISOString(),
          job.id,
          job.attempts + 1,
        )
        .run();
    };
    try {
      if (job.reminder && !(await reminderStillEligible(job.dedupe_key))) {
        await finish(
          "SKIPPED",
          "Member, payment mode, recipient or balance changed. Preview again.",
        );
        continue;
      }
      const mail = JSON.parse(await decryptToken(job.payload_cipher)) as Mail;
      if (job.reminder)
        await db
          .prepare(
            "UPDATE dues_reminder_tracking SET last_attempt_at=? WHERE dedupe_key=?",
          )
          .bind(new Date().toISOString(), job.dedupe_key)
          .run();
      await sendEmail(mail.to, mail.subject, mail.text, mail.html);
    } catch (error) {
      const classification =
        error instanceof MailDeliveryError ? error.outcome : "failed";
      const retry =
        job.attempts < 9 && (!job.reminder || classification === "retry");
      const next = retry
        ? new Date(
            Date.now() + Math.min(60, 2 ** job.attempts) * 60000,
          ).toISOString()
        : null;
      const status = retry
        ? "PENDING"
        : job.reminder && classification === "uncertain"
          ? "UNCERTAIN"
          : "FAILED";
      const reason = job.reminder
        ? error instanceof MailDeliveryError
          ? error.message
          : "Reminder preparation or SMTP configuration failed."
        : "Email delivery failed. Check SMTP configuration and provider logs.";
      await finish(status, reason, next);
      counts.failed++;
      continue;
    }
    // Do not route a database failure after SMTP acceptance through the retry handler.
    await finish("SENT", null);
    counts.sent++;
  }
  return counts;
}
