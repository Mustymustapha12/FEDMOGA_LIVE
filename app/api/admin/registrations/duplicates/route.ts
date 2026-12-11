import { errorResponse, requireAdmin } from "../../../../lib";
import {
  duplicateReview,
  recordDuplicateReview,
} from "../../../../../server/registration-duplicates";
import { HttpError, readJson } from "../../../../../server/security";

function reviewMode(mode: unknown) {
  if (mode !== "test" && mode !== "live")
    throw new HttpError("Choose a payment mode");
  return mode;
}

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const params = new URL(req.url).searchParams;
    const mode = reviewMode(params.get("mode"));
    const page = Number(params.get("page") || 1);
    if (!Number.isSafeInteger(page) || page < 1)
      throw new HttpError("Invalid page");
    return Response.json(await duplicateReview(mode, page), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const {
      mode,
      first,
      second,
      outcome,
      primary,
      fields,
      confirmed,
      expected,
    } = await readJson(req);
    await recordDuplicateReview(
      reviewMode(mode),
      first,
      second,
      outcome,
      admin.email,
      { primary, fields, confirmed, expected },
    );
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
