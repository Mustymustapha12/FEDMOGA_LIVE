import { decryptToken, errorResponse } from "../../../lib";
import { requireMember } from "../../../../server/member-auth";
import {
  badgeMember,
  badgePdf,
  queueMemberBadge,
} from "../../../../server/member-badge";
import { HttpError, rateLimit, readJson } from "../../../../server/security";

export async function GET(req: Request) {
  try {
    const preview = new URL(req.url).searchParams.get("preview");
    let id: string;
    if (preview) {
      let claims;
      try {
        if (preview.length <= 2000)
          claims = JSON.parse(await decryptToken(preview));
      } catch {}
      if (
        claims?.purpose !== "registration-badge-preview" ||
        typeof claims.id !== "string" ||
        !Number.isFinite(claims.expires) ||
        claims.expires <= Date.now()
      )
        throw new HttpError(
          "Badge preview expired. Sign in to download it.",
          403,
        );
      id = claims.id;
    } else id = (await requireMember()).id;
    const member = await badgeMember(id);
    if (!member?.enabled)
      throw new HttpError("Membership badge unavailable.", 404);
    const pdf = await badgePdf(member);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'inline; filename="FEDMOGA-membership-badge.pdf"',
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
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
    if (!(await queueMemberBadge(member.id)))
      throw new HttpError("Membership badge unavailable.", 404);
    return Response.json({
      message: "Your badge email has been queued for delivery.",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
