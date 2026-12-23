import { activeTable } from "../../../../../server/active-records";
import {
  database,
  requireAdmin,
  errorResponse,
  encryptToken,
} from "../../../../lib";
import {
  readJson,
  HttpError,
  appOrigin,
  rateLimit,
} from "../../../../../server/security";
import {
  enqueueMail,
  brandedMail,
  processMailJobs,
} from "../../../../../server/mail-jobs";
import { audit } from "../../../../../server/database";
export async function POST(req: Request) {
  try {
    const admin = await requireAdmin(),
      { id } = await readJson(req);
    if (typeof id !== "string") throw new HttpError("Invalid payment");
    await rateLimit("checkout-reminder:" + id, 3, 86400000);
    const p = await database()
      .prepare(
        `SELECT full_name as name,email,reference FROM ${activeTable("payment")} payments WHERE id=? AND status='PENDING'`,
      )
      .bind(id)
      .first<{ name: string; email: string; reference: string }>();
    if (!p) throw new HttpError("Pending payment not found", 404);
    const token = await encryptToken(
        JSON.stringify({ id, expires: Date.now() + 30 * 86400000 }),
      ),
      url =
        appOrigin() + "/api/paystack/resume?token=" + encodeURIComponent(token);
    const key = "admin-checkout-reminder:" + id + ":" + crypto.randomUUID();
    await enqueueMail(
      key,
      brandedMail(
        p.email,
        "Complete your FEDMOGA registration payment",
        "Complete your registration",
        [
          "Hello " + p.name + ".",
          "You started registration but payment has not yet been confirmed.",
          "Reference: " + p.reference,
          "If you have already paid, we will try to verify it first. Do not make another payment for a confirmed transaction.",
        ],
        url,
        "Continue my payment",
        true,
      ),
      database(),
      null,
      id,
    );
    const result = await processMailJobs(1, { now: true, key });
    await audit(
      admin.email,
      result.sent
        ? "payment.checkout_reminder"
        : "payment.checkout_reminder.not_sent",
      id,
    );
    if (!result.sent)
      throw new HttpError(
        result.failed
          ? "The reminder was attempted immediately, but email submission could not be confirmed. Check Email analysis before retrying."
          : "No email was submitted by this request. Check the email queue.",
        result.failed ? 503 : 409,
      );
    return Response.json({
      message:
        "The mail server accepted the reminder. Inbox delivery is not confirmed.",
    });
  } catch (e) {
    return errorResponse(e);
  }
}
