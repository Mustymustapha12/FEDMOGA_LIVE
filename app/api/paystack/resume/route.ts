import { activeRecord } from "../../../../server/active-records";
import { database, decryptToken, errorResponse } from "../../../lib";
import { appOrigin } from "../../../../server/security";
import { verifyPayment } from "../../../paystack";
function paymentNotice(notice: "reminder-expired" | "checkout-unavailable") {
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
    try {
      const continuation = await verifyPayment(p.reference);
      if (continuation)
        return Response.redirect(
          appOrigin() + "/?continue=" + continuation,
          303,
        );
    } catch {}
    if (p.status === "FAILED") return paymentNotice("checkout-unavailable");
    const checkout = await database()
      .prepare(
        "SELECT authorization_url FROM checkout_links WHERE payment_id=?",
      )
      .bind(data.id)
      .first<{ authorization_url: string }>();
    if (checkout) return Response.redirect(checkout.authorization_url, 303);
    return paymentNotice("checkout-unavailable");
  } catch (e) {
    return errorResponse(e);
  }
}
