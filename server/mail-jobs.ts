import { badgeMailPrefix, badgeMember, badgePdf } from "./member-badge";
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
  const result = await db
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
  return result.meta.changes > 0;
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

export async function processMailJobs(
  limit = 5,
  options: { now?: boolean; failedOnly?: boolean; key?: string } = {},
) {
  const availability = options.now ? "" : "available_at<=? AND ";
  const pending = options.failedOnly
    ? "status='FAILED' AND dedupe_key NOT LIKE 'dues-reminder-v2:%'"
    : "(status='PENDING' OR (status='PROCESSING' AND locked_until<=?))";
  const exact = options.key ? " AND dedupe_key=?" : "";
  const counts = { sent: 0, failed: 0 };
  for (let i = 0; i < Math.min(limit, 10); i++) {
    const job = await transaction(async (db) => {
      const now = new Date().toISOString();
      const row = await db
        .prepare(
          `SELECT id,dedupe_key,payload_cipher,status,attempts,payment_id,member_id FROM email_jobs WHERE (${availability}${pending})${exact} AND ${activeRecord("member", "email_jobs.member_id")} AND ${activeRecord("payment", "email_jobs.payment_id")} ORDER BY created_at LIMIT 1 FOR UPDATE`,
        )
        .bind(
          ...(options.now ? [] : [now]),
          ...(options.failedOnly ? [] : [now]),
          ...(options.key ? [options.key] : []),
        )
        .first<{
          id: string;
          dedupe_key: string;
          payload_cipher: string;
          status: string;
          attempts: number;
          payment_id: string | null;
          member_id: string | null;
        }>();
      if (!row) return null;
      const reminder = row.dedupe_key.startsWith(reminderPrefix);
      const safeRetry =
        reminder ||
        row.dedupe_key.startsWith(badgeMailPrefix + "bulk:") ||
        row.dedupe_key.startsWith("bulk-registration-reminder:");
      const immediate =
        options.now || row.dedupe_key.startsWith("admin-checkout-reminder:");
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
      if ((safeRetry || immediate) && row.status === "PROCESSING") {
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
      return { skip: false, reminder, immediate, safeRetry, ...row } as const;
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
      if (
        job.dedupe_key.startsWith("checkout-reminder:") ||
        job.dedupe_key.startsWith("admin-checkout-reminder:")
      ) {
        const payment = await db
          .prepare(
            `SELECT id FROM ${activeTable("payment")} payments WHERE id=? AND status='PENDING' AND completed=0`,
          )
          .bind(job.payment_id)
          .first();
        if (!payment) {
          await finish(
            "SKIPPED",
            "The registration payment no longer needs a reminder.",
          );
          continue;
        }
      }
      if (
        job.dedupe_key.startsWith("activation:") ||
        job.dedupe_key.startsWith("reset:")
      ) {
        const token = await db
          .prepare(
            `SELECT t.token_hash FROM member_tokens t
           JOIN ${activeTable("member")} m ON m.id=t.member_id
           WHERE t.token_hash=? AND t.member_id=? AND t.used_at IS NULL AND t.expires_at>? AND m.enabled=1`,
          )
          .bind(
            job.dedupe_key.split(":")[1],
            job.member_id,
            new Date().toISOString(),
          )
          .first();
        if (!token) {
          await finish("SKIPPED", "The account link is no longer active.");
          continue;
        }
      }
      if (job.dedupe_key.startsWith("bulk-registration-reminder:")) {
        const payment = await db
          .prepare(
            `SELECT p.id FROM ${activeTable("payment")} p WHERE p.id=? AND p.completed=0
          AND p.status IN ('PENDING','SUCCESS') AND NOT EXISTS(SELECT 1 FROM registrations r WHERE r.payment_id=p.id)`,
          )
          .bind(job.payment_id)
          .first();
        if (!payment) {
          await finish("SKIPPED", "Registration no longer needs a reminder.");
          continue;
        }
      }
      const mail = JSON.parse(await decryptToken(job.payload_cipher)) as Mail;
      if (job.reminder)
        await db
          .prepare(
            "UPDATE dues_reminder_tracking SET last_attempt_at=? WHERE dedupe_key=?",
          )
          .bind(new Date().toISOString(), job.dedupe_key)
          .run();
      let badge: Buffer | undefined;
      if (job.dedupe_key.startsWith(badgeMailPrefix)) {
        const member = job.member_id ? await badgeMember(job.member_id) : null;
        if (!member?.enabled || member.email !== mail.to) {
          await finish(
            "SKIPPED",
            "Membership badge is no longer available for this recipient.",
          );
          continue;
        }
        badge = await badgePdf(member);
      }
      await sendEmail(mail.to, mail.subject, mail.text, mail.html, badge);
    } catch (error) {
      const classification =
        error instanceof MailDeliveryError ? error.outcome : "failed";
      const retry =
        !job.immediate &&
        job.attempts < 9 &&
        (!job.safeRetry || classification === "retry");
      const next = retry
        ? new Date(
            Date.now() + Math.min(60, 2 ** job.attempts) * 60000,
          ).toISOString()
        : null;
      const status = retry
        ? "PENDING"
        : (job.safeRetry || job.immediate) && classification === "uncertain"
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
