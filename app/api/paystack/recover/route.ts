import { registrationTransaction } from "../../../../server/registration-duplicates";
import { audit } from "../../../../server/database";
import { activeRecord } from "../../../../server/active-records";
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
        `SELECT id,email,completed FROM ${activeTable("payment")} payments WHERE reference=?`,
      )
      .bind(reference)
      .first<{ id: string; email: string; completed: number }>();
    if (!p || normalizeRegistrationEmail(p.email) !== normalized)
      throw new HttpError(
        "No unfinished payment matches that email and reference. Check your details or contact FEDMOGA.",
        404,
      );
    if (p.completed)
      return Response.json(
        { registrationComplete: true },
        { headers: { "Cache-Control": "no-store" } },
      );
    let token;
    try {
      token = await registrationToken(reference);
    } catch (error) {
      if (error instanceof UnpaidPaymentError) {
        const released = await registrationTransaction(async (db) => {
          const changed = await db
            .prepare(
              `UPDATE payments p SET status='FAILED'
            WHERE p.id=? AND p.reference=? AND LOWER(TRIM(p.email))=? AND p.completed=0
              AND p.paid_at IS NULL AND p.token_hash IS NULL AND p.token_cipher IS NULL
              AND p.status='PENDING' AND ${activeRecord("payment", "p.id")}
              AND NOT EXISTS(SELECT 1 FROM manual_payments m WHERE m.payment_id=p.id)
              AND NOT EXISTS(SELECT 1 FROM registrations r WHERE r.payment_id=p.id)`,
            )
            .bind(p.id, reference, normalized)
            .run();
          if (changed.meta.changes)
            await audit(
              "system",
              "checkout.unpaid.self_released",
              reference,
              db,
            );
          return (
            changed.meta.changes > 0 ||
            !!(await db
              .prepare(
                `SELECT id FROM payments WHERE id=? AND status='FAILED' AND completed=0 AND paid_at IS NULL AND ${activeRecord("payment", "payments.id")}`,
              )
              .bind(p.id)
              .first())
          );
        });
        if (released)
          return Response.json(
            {
              checkoutReleased: true,
              message:
                "Paystack confirmed this attempt was unpaid. You can start a fresh checkout with the same email and phone.",
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        throw new HttpError(
          "The payment changed while it was checked. Verify the original reference again before paying.",
          409,
        );
      }
      throw error;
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
