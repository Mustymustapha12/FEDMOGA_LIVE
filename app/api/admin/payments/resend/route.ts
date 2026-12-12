import { activeTable } from "../../../../../server/active-records";
import { emailConfiguration } from "../../../../../server/email";
import { database, errorResponse, requireAdmin } from "../../../../lib";
import { readJson, HttpError } from "../../../../../server/security";
import { sendContinuation } from "../../../../../server/email";
import { registrationToken } from "../../../../../server/manual-payments";
import { audit } from "../../../../../server/database";
export async function POST(req: Request) {
  try {
    const admin = await requireAdmin(),
      { id } = await readJson(req);
    if (typeof id !== "string") throw new HttpError("Invalid payment");
    if (!(await emailConfiguration()).configured)
      throw new HttpError(
        "Configure SMTP email delivery in Registration & Payment Settings first",
        503,
      );
    const p = await database()
      .prepare(
        `SELECT reference FROM ${activeTable("payment")} payments WHERE id=? AND status='SUCCESS' AND completed=0`,
      )
      .bind(id)
      .first<{ reference: string }>();
    if (!p) throw new HttpError("Eligible payment not found", 404);
    const token = await registrationToken(p.reference);
    if (!token) throw new HttpError("Registration already completed", 409);
    await sendContinuation(p.reference, token, true);
    await audit(admin.email, "payment.link_resent", id);
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
