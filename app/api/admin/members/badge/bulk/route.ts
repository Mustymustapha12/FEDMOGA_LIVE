import {
  decryptToken,
  encryptToken,
  errorResponse,
  requireAdmin,
  setting,
} from "../../../../../lib";
import {
  badgeBatch,
  badgeBatchSize,
  queueBulkBadge,
} from "../../../../../../server/member-badge";
import { audit, transaction } from "../../../../../../server/database";
import {
  HttpError,
  rateLimit,
  readJson,
} from "../../../../../../server/security";
import { lockAdminAccounts } from "../../../../../../server/account-lifecycle";

type Preview = {
  purpose: "bulk-badges";
  actor: string;
  mode: string;
  expiry: number;
  recipients: { id: string; email: string }[];
};

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin(true);
    const input = await readJson(req);
    const mode = await setting("paystack_mode", "test");
    if (mode !== "live" && mode !== "test")
      throw new HttpError("Unknown registration mode.", 409);
    await rateLimit("bulk-badges:" + admin.id, 20, 60_000);
    if (input.action === "preview") {
      const { results } = await badgeBatch(mode);
      const recipients = results.map(({ id, name, email }) => ({
        id,
        name,
        email,
      }));
      const preview: Preview = {
        purpose: "bulk-badges",
        actor: admin.id,
        mode,
        expiry: Date.now() + 10 * 60_000,
        recipients: recipients.map(({ id, email }) => ({ id, email })),
      };
      return Response.json(
        {
          mode,
          total: Number(results[0]?.total ?? 0),
          recipients,
          token: await encryptToken(JSON.stringify(preview)),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (
      input.action !== "confirm" ||
      input.confirmed !== true ||
      typeof input.token !== "string" ||
      input.token.length > 40000
    )
      throw new HttpError("Preview and confirm a badge email batch first.");
    let preview: Preview;
    try {
      preview = JSON.parse(await decryptToken(input.token));
    } catch {
      throw new HttpError(
        "This preview is invalid. Preview recipients again.",
        409,
      );
    }
    if (
      preview?.purpose !== "bulk-badges" ||
      preview.actor !== admin.id ||
      preview.mode !== mode ||
      !(preview.expiry > Date.now()) ||
      !Array.isArray(preview.recipients) ||
      preview.recipients.length > badgeBatchSize
    )
      throw new HttpError(
        "This preview has expired or the registration mode changed. Preview recipients again.",
        409,
      );
    let queued = 0;
    await transaction(async (db) => {
      await lockAdminAccounts(db, admin);
      const selectedMode = await db
        .prepare(
          "SELECT value FROM settings WHERE `key`='paystack_mode' FOR UPDATE",
        )
        .first<{ value: string }>();
      if ((selectedMode?.value ?? "test") !== mode)
        throw new HttpError(
          "Registration mode changed. Preview recipients again.",
          409,
        );
      for (const member of preview.recipients)
        if (await queueBulkBadge(member.id, member.email, mode, db)) queued++;
      if (queued)
        await audit(
          admin.email,
          "member.badge.bulk.queued",
          JSON.stringify({ mode, queued }),
          db,
        );
    });
    return Response.json({
      queued,
      skipped: preview.recipients.length - queued,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
