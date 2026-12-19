import { errorResponse, requireAdmin } from "../../../../lib";
import { queueMemberBadge } from "../../../../../server/member-badge";
import { HttpError, rateLimit, readJson } from "../../../../../server/security";
import { audit, transaction } from "../../../../../server/database";

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin(true);
    const { id } = await readJson(req);
    if (typeof id !== "string") throw new HttpError("Select a member.");
    await rateLimit("badge-admin-email:" + id, 3, 86400000);
    await transaction(async (db) => {
      if (!(await queueMemberBadge(id, db, true)))
        throw new HttpError("Membership badge unavailable.", 404);
      await audit(admin.email, "member.badge.email", id, db);
    });
    return Response.json({ message: "Membership badge email queued." });
  } catch (error) {
    return errorResponse(error);
  }
}
