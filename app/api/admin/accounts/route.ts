import { errorResponse, requireAdmin } from "../../../lib";
import { deactivateAccount } from "../../../../server/account-lifecycle";
import { rateLimit, readJson } from "../../../../server/security";

export async function DELETE(req: Request) {
  try {
    const actor = await requireAdmin();
    const input = await readJson(req);
    await rateLimit("account-deactivation:" + actor.id, 20, 60_000);
    await deactivateAccount(actor, input);
    return Response.json({
      message:
        "Account deactivated. Registration and financial history were preserved.",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
