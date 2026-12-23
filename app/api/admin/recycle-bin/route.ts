import { eraseArchivedMember } from "../../../../server/member-erasure";
import { csvText } from "../../../report-data";
import { errorResponse, requireAdmin } from "../../../lib";
import {
  archiveEntry,
  recycleDetails,
  recyclePage,
  restoreEntry,
  resolveUnpaidAttempt,
} from "../../../../server/recycle-bin";
import { HttpError, rateLimit, readJson } from "../../../../server/security";

export async function GET(req: Request) {
  try {
    const admin = await requireAdmin();
    const params = new URL(req.url).searchParams;
    const id = params.get("id");
    if (id) {
      const detail = await recycleDetails(admin, id);
      if (params.get("format") === "csv")
        return new Response(
          csvText([
            [
              "Record type",
              "Record ID",
              "Archived by",
              "Archived at",
              "Archived fields",
            ],
            ...detail.records.map((row) => [
              row.kind,
              row.sourceId,
              detail.actor,
              detail.archivedAt,
              JSON.stringify(row.details),
            ]),
          ]),
          {
            headers: {
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition":
                'attachment; filename="fedmoga-recycle-entry.csv"',
              "Cache-Control": "no-store",
            },
          },
        );
      return Response.json(detail, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    return Response.json(await recyclePage(admin, params), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const input = await readJson(req);
    await rateLimit("recycle-bin:" + admin.id, 30, 60_000);
    if (input.action === "archive")
      return Response.json(await archiveEntry(admin, input));
    if (input.action === "restore")
      return Response.json(await restoreEntry(admin, input));
    if (input.action === "erase-member")
      return Response.json(await eraseArchivedMember(admin, input));
    if (input.action === "release" || input.action === "purge")
      return Response.json(
        await resolveUnpaidAttempt(admin, input, input.action),
      );
    throw new HttpError("Choose a valid recycle bin action.");
  } catch (error) {
    return errorResponse(error);
  }
}
