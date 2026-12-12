import { activeTable } from "./active-records";
import { decryptToken, encryptToken, setting } from "../app/lib";
import { database, transaction, audit } from "./database";
import { today } from "./calendar";
import { duesConfig } from "./dues";
import {
  eligibleReminder,
  reminderMemberFields,
  reminderPrefix,
  type ReminderMember,
  type ReminderRecipient,
} from "./dues-reminder-policy";
import { appOrigin, HttpError } from "./security";
import { brandedMail, enqueueMail } from "./mail-jobs";
import { membershipReportScope } from "./admin-reports";
import { paging } from "./membership-admin";

type Db = ReturnType<typeof database>;
type ReminderType = "individual" | "bulk" | "scheduled";
const maxRecipients = 100;
const tokenScope = "fedmoga-dues-reminder-preview";

async function getMembers(db: Db, mode: string, ids: string[], lock = false) {
  if (!ids.length) return [];
  const { results } = await db
    .prepare(
      `SELECT ${reminderMemberFields} FROM ${activeTable("member")} members
    WHERE mode=? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id${lock ? " FOR UPDATE" : ""}`,
    )
    .bind(mode, ...ids)
    .all<ReminderMember>();
  return results;
}
export async function enqueueDuesReminder(
  db: Db,
  recipient: ReminderRecipient,
  administrator: string,
  type: ReminderType,
  date: string,
) {
  const key = reminderPrefix + recipient.id + ":" + date;
  const inserted = await db
    .prepare(
      `INSERT IGNORE INTO dues_reminder_tracking
    (dedupe_key,member_id,mode,recipient,member_name,initiating_admin,reminder_type,plan,outstanding_kobo,due_date,fingerprint,queued_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(
      key,
      recipient.id,
      recipient.mode,
      recipient.email,
      recipient.name,
      administrator,
      type,
      recipient.plan,
      recipient.amount * 100,
      recipient.dueDate,
      recipient.fingerprint,
      new Date().toISOString(),
    )
    .run();
  if (!inserted.meta.changes) return false;
  const amount = "₦" + recipient.amount.toLocaleString("en-NG");
  const plan = recipient.plan === "annually" ? "annual" : recipient.plan;
  await enqueueMail(
    key,
    brandedMail(
      recipient.email,
      "FEDMOGA membership dues reminder",
      "Membership dues reminder",
      [
        "Hello " + recipient.name + ".",
        "Your estimated outstanding balance for one " +
          plan +
          " membership renewal is " +
          amount +
          ".",
        recipient.dueDate
          ? "Your membership was paid through " +
            recipient.dueDate +
            " (Lagos)."
          : "There is no paid-through date on record.",
        "Sign in to the FEDMOGA member portal, choose your dues plan and follow the payment instructions. If you have already paid, check your payment history or contact FEDMOGA through the portal before paying again.",
      ],
      appOrigin() + "/member",
      "Open member portal",
    ),
    db,
    recipient.id,
  );
  return true;
}

function validId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,36}$/.test(id);
}

export async function prepareReminder(
  actor: { id: string },
  input: Record<string, unknown>,
) {
  const type: ReminderType =
    input.memberId === undefined ? "bulk" : "individual";
  const params = new URLSearchParams();
  if (type === "individual" && !validId(input.memberId))
    throw new HttpError("Choose a valid member.");
  if (type === "bulk") {
    if (
      !input.filters ||
      typeof input.filters !== "object" ||
      Array.isArray(input.filters)
    )
      throw new HttpError("Provide the membership report filters.");
    for (const [key, value] of Object.entries(input.filters)) {
      if (
        ![
          "mode",
          "status",
          "plan",
          "expiryFrom",
          "expiryTo",
          "paymentFrom",
          "paymentTo",
          "name",
          "email",
          "phone",
          "cohort",
        ].includes(key) ||
        typeof value !== "string"
      )
        throw new HttpError("Invalid reminder filters.");
      params.set(key, value);
    }
  }
  const mode = await setting("paystack_mode", "test");
  if (params.has("mode") && params.get("mode") !== mode)
    throw new HttpError(
      "Switch to the current payment mode to queue reminders.",
      409,
    );
  params.set("mode", mode);
  const scope = await membershipReportScope(
    params,
    type === "individual" ? String(input.memberId) : undefined,
  );
  const db = database();
  const { results } = await db
    .prepare(
      scope.cte +
        `
    SELECT rowKey AS id FROM report_rows WHERE outstanding>0
    ORDER BY name,rowKey LIMIT ${maxRecipients + 1}`,
    )
    .bind(...scope.values)
    .all<{ id: string }>();
  if (results.length > maxRecipients)
    throw new HttpError(
      "More than 100 eligible members match. Narrow the filters and preview another batch.",
      409,
    );
  const date = today();
  const config = await duesConfig();
  const members = await getMembers(
    db,
    mode,
    results.map(({ id }) => id),
  );
  const recipients = members
    .flatMap((member) => {
      const match = eligibleReminder(member, config, date);
      return match ? [match] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const digestList = recipients.map(({ id, fingerprint }) => ({
    id,
    fingerprint,
  }));
  return {
    type,
    mode,
    recipients: recipients.map(
      ({ id, name, email, plan, amount, dueDate }) => ({
        id,
        name,
        email,
        plan,
        amount,
        dueDate,
      }),
    ),
    count: recipients.length,
    total: recipients.reduce((sum, item) => sum + item.amount, 0),
    paymentInstructions:
      "Sign in to the FEDMOGA member portal, select a dues plan and follow the payment instructions.",
    token: recipients.length
      ? await encryptToken(
          JSON.stringify({
            scope: tokenScope,
            actorId: actor.id,
            mode,
            date,
            expires: Date.now() + 15 * 60000,
            type,
            recipients: digestList,
          }),
        )
      : null,
  };
}

type PreviewToken = {
  scope: string;
  actorId: string;
  mode: string;
  date: string;
  expires: number;
  type: ReminderType;
  recipients: { id: string; fingerprint: string }[];
};
export async function confirmReminder(
  actor: { id: string; email: string },
  input: Record<string, unknown>,
) {
  if (
    input.confirmed !== true ||
    typeof input.token !== "string" ||
    input.token.length > 30000
  )
    throw new HttpError(
      "Review the recipients and explicitly confirm the reminder.",
    );
  let preview: PreviewToken;
  try {
    preview = JSON.parse(await decryptToken(input.token));
  } catch {
    throw new HttpError("Invalid reminder preview.", 400);
  }
  const date = today(),
    mode = await setting("paystack_mode", "test");
  if (
    preview.scope !== tokenScope ||
    preview.actorId !== actor.id ||
    preview.date !== date ||
    preview.expires < Date.now() ||
    preview.mode !== mode ||
    !["individual", "bulk"].includes(preview.type) ||
    !Array.isArray(preview.recipients) ||
    !preview.recipients.length ||
    preview.recipients.length > maxRecipients ||
    !preview.recipients.every(({ id }) => validId(id))
  )
    throw new HttpError(
      "The reminder preview expired or no longer matches this administrator and payment mode.",
      409,
    );

  const config = await duesConfig();
  return transaction(async (db) => {
    const members = await getMembers(
      db,
      mode,
      preview.recipients.map(({ id }) => id),
      true,
    );
    const expected = new Map(
      preview.recipients.map(({ id, fingerprint }) => [id, fingerprint]),
    );
    let queued = 0,
      duplicates = 0,
      changed = expected.size - members.length;
    for (const member of members) {
      const candidate = eligibleReminder(member, config, date);
      if (!candidate || expected.get(member.id) !== candidate.fingerprint) {
        changed++;
        continue;
      }
      if (
        await enqueueDuesReminder(
          db,
          candidate,
          actor.email,
          preview.type,
          date,
        )
      )
        queued++;
      else duplicates++;
    }
    await audit(
      actor.email,
      "dues_reminder.confirmed",
      `${preview.type} queued=${queued} duplicate=${duplicates} changed=${changed}`,
      db,
    );
    return { queued, duplicates, changed };
  });
}

export async function reminderHistory(params: URLSearchParams) {
  const { page, size, offset } = paging(params);
  const mode = await setting("paystack_mode", "test");
  return transaction(async (db) => {
    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM dues_reminder_tracking WHERE mode=?")
      .bind(mode)
      .first<{ n: number }>();
    const { results } = await db
      .prepare(
        `
      SELECT t.dedupe_key AS id,t.member_id AS memberId,t.recipient,t.member_name AS name,t.initiating_admin AS actor,
        t.reminder_type AS type,t.plan,t.outstanding_kobo AS outstandingKobo,t.due_date AS dueDate,t.queued_at AS queuedAt,t.last_attempt_at AS lastAttemptAt,
        COALESCE(j.status,'UNAVAILABLE') AS status,j.attempts,j.available_at AS retryAt,j.sent_at AS submittedAt,j.last_error AS reason
      FROM dues_reminder_tracking t LEFT JOIN email_jobs j ON j.dedupe_key=t.dedupe_key
      WHERE t.mode=? ORDER BY t.queued_at DESC,t.dedupe_key DESC LIMIT ? OFFSET ?`,
      )
      .bind(mode, size, offset)
      .all<Record<string, string | number | null>>();
    return { page, size, mode, total: count?.n ?? 0, reminders: results };
  });
}
export type ReminderPreview = Awaited<ReturnType<typeof prepareReminder>>;
export type ReminderHistory = Awaited<ReturnType<typeof reminderHistory>>;
