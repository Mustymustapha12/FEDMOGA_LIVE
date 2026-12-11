import { errorResponse, requireAdmin } from "../../../../lib";
import {
  recordId,
  registrationDetail,
} from "../../../../../server/admin-records";
import { HttpError } from "../../../../../server/security";

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const params = new URL(req.url).searchParams;
    const registrationId = params.get("registrationId");
    const paymentId = params.get("paymentId");
    if (
      params.getAll("registrationId").length +
        params.getAll("paymentId").length !==
      1
    )
      throw new HttpError("Provide one registration or payment ID");
    const detail = await registrationDetail(
      registrationId === null
        ? { paymentId: recordId(paymentId) }
        : { registrationId: recordId(registrationId) },
    );
    return Response.json(detail, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
