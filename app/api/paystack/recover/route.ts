import { UnpaidPaymentError } from "../../../../server/payment-validation";
import { sendEmail } from "../../../../server/email";
import { activeTable } from "../../../../server/active-records";
import { database, encryptToken, errorResponse, setting } from "../../../lib";
import { normalizeRegistrationEmail } from "../../../registration-identity";
import {
  appOrigin,
  readJson,
  rateLimit,
  validEmail,
  HttpError,
} from "../../../../server/security";
import { registrationToken } from "../../../../server/manual-payments";
export async function POST(req: Request) {
  try {
    const { email, reference, action } = await readJson(req);
    const normalized = normalizeRegistrationEmail(email);
    if (action === "email-checkout") {
      if (!validEmail(normalized))
        throw new HttpError("Enter the email used to start payment.");
      await rateLimit("checkout-link-request:" + normalized, 2, 3600_000);
      const mode = await setting("paystack_mode", "test");
      const { results } = await database()
        .prepare(
          `SELECT id,email FROM ${activeTable("payment")} payments WHERE LOWER(TRIM(email))=? AND mode=? AND status='PENDING' AND completed=0 LIMIT 2`,
        )
        .bind(normalized, mode)
        .all<{ id: string; email: string }>();
      if (results.length === 1) {
        const match = results[0];
        const token = await encryptToken(
          JSON.stringify({ id: match.id, expires: Date.now() + 3600_000 }),
        );
        const url =
          appOrigin() +
          "/api/paystack/resume?token=" +
          encodeURIComponent(token);
        try {
          await sendEmail(
            match.email,
            "Resume your FEDMOGA checkout",
            "Open your private checkout link within one hour:\n\n" + url,
          );
        } catch {
          console.error("Checkout recovery email could not be submitted");
        }
      }
      return Response.json(
        {
          message:
            "If one pending checkout matches this email, we will try to email a private link. If it does not arrive, contact FEDMOGA before paying again.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (
      !validEmail(normalized) ||
      typeof reference !== "string" ||
      !/^FEDMOGA-[A-Za-z0-9-]{12,80}$/.test(reference)
    )
      throw new HttpError("Enter your payment email and reference");
    await rateLimit("recover:" + normalized, 10, 3600_000);
    const p = await database()
      .prepare(
        `SELECT id,email,status FROM ${activeTable("payment")} payments WHERE reference=? AND completed=0`,
      )
      .bind(reference)
      .first<{ id: string; email: string; status: string }>();
    if (!p || normalizeRegistrationEmail(p.email) !== normalized)
      throw new HttpError(
        "No unfinished payment matches that email and reference. Check your details or contact FEDMOGA.",
        404,
      );
    let token;
    try {
      token = await registrationToken(reference);
    } catch (error) {
      if (p.status !== "PENDING") throw error;
      const checkout = await database()
        .prepare(
          `SELECT c.authorization_url FROM checkout_links c JOIN ${activeTable("payment")} p ON p.id=c.payment_id WHERE p.id=? AND p.status='PENDING' AND p.completed=0`,
        )
        .bind(p.id)
        .first<{ authorization_url: string }>();
      if (checkout && error instanceof UnpaidPaymentError) {
        const url = new URL(checkout.authorization_url);
        if (
          url.protocol === "https:" &&
          url.hostname === "checkout.paystack.com"
        )
          return Response.json(
            { checkoutUrl: url.toString() },
            { headers: { "Cache-Control": "no-store" } },
          );
      }
      if (
        checkout ||
        (!(error instanceof UnpaidPaymentError) &&
          !(error instanceof HttpError && error.status === 502))
      )
        throw error;
      throw new HttpError(
        "The earlier checkout has no usable link. Ask FEDMOGA to verify and release the unpaid attempt before paying again.",
        409,
      );
    }
    if (!token)
      throw new HttpError(
        "This payment has already been used to register",
        409,
      );
    return Response.json(
      { ok: true, token },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
