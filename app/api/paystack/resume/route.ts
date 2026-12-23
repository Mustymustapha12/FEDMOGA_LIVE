import { UnpaidPaymentError } from "../../../../server/payment-validation";
import { activeRecord } from "../../../../server/active-records";
import { database, decryptToken, errorResponse } from "../../../lib";
import { appOrigin } from "../../../../server/security";
import { verifyPayment } from "../../../paystack";
function paymentNotice(
  notice: "reminder-expired" | "checkout-unavailable" | "verification-pending",
) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: appOrigin() + "/?payment=" + notice,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export async function GET(req: Request) {
  try {
    const token = new URL(req.url).searchParams.get("token");
    if (!token || token.length > 2000) return paymentNotice("reminder-expired");
    let data;
    try {
      data = JSON.parse(await decryptToken(token));
    } catch {
      return paymentNotice("reminder-expired");
    }
    if (
      typeof data?.id !== "string" ||
      !Number.isFinite(data.expires) ||
      data.expires <= Date.now()
    )
      return paymentNotice("reminder-expired");
    const p = await database()
      .prepare(
        `SELECT reference,completed,status FROM payments WHERE id=? AND ${activeRecord("payment", "payments.id")}`,
      )
      .bind(data.id)
      .first<{ reference: string; completed: number; status: string }>();
    if (!p) return paymentNotice("checkout-unavailable");
    if (p.completed) return Response.redirect(appOrigin() + "/member", 303);
    let canResume = false;
    try {
      const continuation = await verifyPayment(p.reference);
      if (continuation)
        return Response.redirect(
          appOrigin() + "/?continue=" + continuation,
          303,
        );
    } catch (error) {
      canResume = error instanceof UnpaidPaymentError;
    }
    if (p.status === "FAILED") return paymentNotice("checkout-unavailable");
    const checkout = await database()
      .prepare(
        "SELECT authorization_url FROM checkout_links WHERE payment_id=?",
      )
      .bind(data.id)
      .first<{ authorization_url: string }>();
    if (checkout && canResume) {
      const target = new URL(checkout.authorization_url);
      if (
        target.protocol === "https:" &&
        target.hostname === "checkout.paystack.com"
      )
        return Response.redirect(target, 303);
    }
    if (checkout) return paymentNotice("verification-pending");
    return paymentNotice("checkout-unavailable");
  } catch (e) {
    return errorResponse(e);
  }
}
