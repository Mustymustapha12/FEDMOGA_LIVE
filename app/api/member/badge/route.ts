import { errorResponse } from "../../../lib";
import { requireMember } from "../../../../server/member-auth";
import {
  badgeMember,
  badgePdf,
  queueMemberBadge,
} from "../../../../server/member-badge";
import { HttpError, rateLimit, readJson } from "../../../../server/security";

export async function GET() {
  try {
    const account = await requireMember();
    const member = await badgeMember(account.id);
    if (!member?.enabled)
      throw new HttpError("Membership badge unavailable.", 404);
    const pdf = await badgePdf(member);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'inline; filename="FEDMOGA-membership-badge.pdf"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const member = await requireMember();
    await readJson(req);
    await rateLimit("badge-email:" + member.id, 3, 86400000);
    if (!(await queueMemberBadge(member.id, undefined, true)))
      throw new HttpError("Membership badge unavailable.", 404);
    return Response.json({
      message: "Your badge email has been queued for delivery.",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
