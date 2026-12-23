import { database, errorResponse, requireAdmin } from "../../../../lib";
import { audit } from "../../../../../server/database";
import { HttpError, rateLimit, readJson } from "../../../../../server/security";
import { processMailJobs } from "../../../../../server/mail-jobs";
import { paging } from "../../../../../server/membership-admin";

const statuses = [
  "PENDING",
  "PROCESSING",
  "SENT",
  "FAILED",
  "SKIPPED",
  "UNCERTAIN",
];
export async function GET(req: Request) {
  try {
    await requireAdmin(true);
    const params = new URL(req.url).searchParams;
    const { page, size, offset } = paging(params);
    const status = params.get("status") || "";
    if (status && !statuses.includes(status))
      throw new HttpError("Invalid email status.");
    const db = database();
    const groups = await db
      .prepare(
        "SELECT status, COUNT(*) AS total FROM email_jobs GROUP BY status",
      )
      .all<{ status: string; total: number }>();
    const { results: rows } = await db
      .prepare(
        `SELECT j.id,j.status,j.attempts,j.created_at AS createdAt,
      j.sent_at AS sentAt,j.available_at AS nextAttempt,j.last_error AS failure,
      SUBSTRING_INDEX(j.dedupe_key,':',1) AS type,COALESCE(m.email,p.email) AS accountEmail,
      j.status IN ('FAILED','PENDING') AND j.dedupe_key NOT LIKE 'dues-reminder-v2:%' AS eligible
      FROM email_jobs j LEFT JOIN members m ON m.id=j.member_id LEFT JOIN payments p ON p.id=j.payment_id
      ${status ? "WHERE j.status=?" : ""} ORDER BY j.created_at DESC,j.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...(status ? [status] : []), size, offset)
      .all();
    const counts = Object.fromEntries(
      groups.results.map((item) => [item.status, Number(item.total)]),
    );
    return Response.json(
      {
        page,
        size,
        rows,
        counts,
        total: status
          ? counts[status] || 0
          : Object.values(counts).reduce((a, b) => a + b, 0),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(req: Request) {
  try {
    const admin = await requireAdmin(true);
    const { id, confirmed } = await readJson(req);
    if (typeof id !== "string" || confirmed !== true)
      throw new HttpError("Confirm the selected email.");
    await rateLimit("email-analysis:" + admin.id, 20, 60_000);
    const job = await database()
      .prepare(
        "SELECT status,dedupe_key AS jobKey FROM email_jobs WHERE id=? AND status IN ('PENDING','FAILED') AND dedupe_key NOT LIKE 'dues-reminder-v2:%'",
      )
      .bind(id)
      .first<{ status: string; jobKey: string }>();
    if (!job)
      throw new HttpError("This email cannot be retried from here.", 409);
    const result = await processMailJobs(1, {
      now: true,
      failedOnly: job.status === "FAILED",
      key: job.jobKey,
    });
    await audit(admin.email, "email_jobs.manual_attempt", id);
    return Response.json({
      message: result.sent
        ? "Mail server accepted the email. Inbox delivery is unconfirmed."
        : result.failed
          ? "Email was attempted. Check the updated status and error."
          : "No email was submitted. Check the updated status.",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
