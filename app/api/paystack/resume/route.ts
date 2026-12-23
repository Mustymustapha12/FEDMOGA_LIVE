import { UnpaidPaymentError } from "../../../../server/payment-validation";
import { activeRecord } from "../../../../server/active-records";
import { database, decryptToken, errorResponse } from "../../../lib";
import { appOrigin } from "../../../../server/security";
import { registrationToken } from "../../../../server/manual-payments";
function paymentNotice(
  notice:
    | "reminder-expired"
    | "checkout-unavailable"
    | "verification-pending"
    | "checkout-unpaid"
    | "complete",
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
    if (p.completed) return paymentNotice("complete");
    try {
      const continuation = await registrationToken(p.reference);
      if (continuation)
        return Response.redirect(
          appOrigin() + "/?continue=" + continuation,
          303,
        );
      return paymentNotice("complete");
    } catch (error) {
      if (error instanceof UnpaidPaymentError)
        return paymentNotice("checkout-unpaid");
      if (p.status === "FAILED") return paymentNotice("checkout-unavailable");
      return paymentNotice("verification-pending");
    }
  } catch (e) {
    return errorResponse(e);
  }
}
