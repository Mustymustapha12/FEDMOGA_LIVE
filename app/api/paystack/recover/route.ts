import { activeTable } from "../../../../server/active-records";
import { database, errorResponse } from "../../../lib";
import { normalizeRegistrationEmail } from "../../../registration-identity";
import {
  readJson,
  rateLimit,
  validEmail,
  HttpError,
} from "../../../../server/security";
import { registrationToken } from "../../../../server/manual-payments";
export async function POST(req: Request) {
  try {
    const { email, reference } = await readJson(req);
    const normalized = normalizeRegistrationEmail(email);
    if (
      !validEmail(normalized) ||
      typeof reference !== "string" ||
      !/^FEDMOGA-[A-Za-z0-9-]{12,80}$/.test(reference)
    )
      throw new HttpError("Enter your payment email and reference");
    await rateLimit("recover:" + normalized, 10, 3600_000);
    const p = await database()
      .prepare(
        `SELECT email FROM ${activeTable("payment")} payments WHERE reference=? AND completed=0`,
      )
      .bind(reference)
      .first<{ email: string }>();
    if (!p || normalizeRegistrationEmail(p.email) !== normalized)
      throw new HttpError(
        "No unfinished payment matches that email and reference. Check your details or contact FEDMOGA.",
        404,
      );
    const token = await registrationToken(reference);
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
