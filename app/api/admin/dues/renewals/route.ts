import { errorResponse, requireAdmin } from "../../../../lib";
import { listRenewals } from "../../../../../server/membership-admin";

export async function GET(req: Request) {
  try {
    await requireAdmin();
    return Response.json(await listRenewals(new URL(req.url).searchParams), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
