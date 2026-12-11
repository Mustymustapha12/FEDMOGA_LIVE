import { errorResponse, requireAdmin } from "../../../lib";
import {
  exportReport,
  reportKind,
  reportPage,
} from "../../../../server/admin-reports";

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const params = new URL(req.url).searchParams;
    const kind = reportKind(params.get("kind"));
    if (params.get("format") === "csv") return await exportReport(kind, params);
    return Response.json(await reportPage(kind, params), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
