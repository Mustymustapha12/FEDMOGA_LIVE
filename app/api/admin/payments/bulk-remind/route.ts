import { activeTable } from "../../../../../server/active-records";
import { audit, transaction } from "../../../../../server/database";
import { brandedMail, enqueueMail } from "../../../../../server/mail-jobs";
import {
  appOrigin,
  HttpError,
  rateLimit,
  readJson,
  validEmail,
} from "../../../../../server/security";
import { today } from "../../../../../server/calendar";
import {
  encryptToken,
  errorResponse,
  requireAdmin,
  setting,
} from "../../../../lib";

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin(true);
    const { ids, confirmed } = await readJson(req);
    if (
      confirmed !== true ||
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 50 ||
      ids.some(
        (id) => typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,36}$/.test(id),
      )
    )
      throw new HttpError("Select and confirm 1–50 incomplete registrations.");
    const unique = [...new Set<string>(ids)];
    await rateLimit("bulk-registration-reminder:" + admin.id, 10, 60_000);
    const mode = await setting("paystack_mode", "test");
    const queued = await transaction(async (db) => {
      const { results } = await db
        .prepare(
          `SELECT p.id,p.email,p.reference,p.full_name AS name,p.status
         FROM ${activeTable("payment")} p
         WHERE p.id IN (${unique.map(() => "?").join(",")}) AND p.mode=?
         AND p.completed=0 AND p.status IN ('PENDING','SUCCESS')
         AND NOT EXISTS(SELECT 1 FROM registrations r WHERE r.payment_id=p.id)`,
        )
        .bind(...unique, mode)
        .all<{
          id: string;
          email: string;
          reference: string;
          name: string;
          status: string;
        }>();
      let count = 0;
      for (const row of results) {
        if (!validEmail(row.email)) continue;
        const token = await encryptToken(
          JSON.stringify({ id: row.id, expires: Date.now() + 30 * 86400_000 }),
        );
        const url =
          appOrigin() +
          "/api/paystack/resume?token=" +
          encodeURIComponent(token);
        const paid = row.status === "SUCCESS";
        if (
          await enqueueMail(
            "bulk-registration-reminder:" + row.id + ":" + today(),
            brandedMail(
              row.email,
              "Complete your FEDMOGA registration",
              "Complete your registration",
              [
                "Hello " + row.name + ".",
                paid
                  ? "Your payment is confirmed. Use this link to complete your registration."
                  : "Open the link to check your existing payment and find out how to continue.",
                "Payment reference: " + row.reference,
              ],
              url,
              paid ? "Continue registration" : "Check my payment",
              true,
            ),
            db,
            null,
            row.id,
          )
        )
          count++;
      }
      if (count)
        await audit(
          admin.email,
          "payment.registration_reminder.bulk",
          JSON.stringify({ mode, queued: count }),
          db,
        );
      return count;
    });
    return Response.json({ queued, skipped: unique.length - queued });
  } catch (error) {
    return errorResponse(error);
  }
}
