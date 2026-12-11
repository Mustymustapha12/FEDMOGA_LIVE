import { errorResponse, requireAdmin } from "../../../../lib";
import { memberDetail, recordId } from "../../../../../server/admin-records";

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const id = recordId(new URL(req.url).searchParams.get("id"));
    const detail = await memberDetail(id);
    return Response.json(detail, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
