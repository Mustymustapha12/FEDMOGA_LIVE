import { database, errorResponse, requireAdmin } from "../../../../lib";
import { badgeMember, badgePdf } from "../../../../../server/member-badge";
import { HttpError } from "../../../../../server/security";
import { recordId } from "../../../../../server/admin-records";
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const id = recordId(new URL(req.url).searchParams.get("registrationId"));
    const account = await database()
      .prepare("SELECT id FROM members WHERE registration_id=?")
      .bind(id)
      .first<{ id: string }>();
    const member = account && (await badgeMember(account.id));
    if (!member?.enabled)
      throw new HttpError(
        "There is no active badge for this registration.",
        404,
      );
    return new Response(new Uint8Array(await badgePdf(member)), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'inline; filename="FEDMOGA-membership-badge.pdf"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
