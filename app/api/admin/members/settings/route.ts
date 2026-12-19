import { requireAdmin, errorResponse, putSetting } from "../../../../lib";
import { readJson, HttpError } from "../../../../../server/security";
import { audit, transaction } from "../../../../../server/database";
import { plans, today } from "../../../../../server/calendar";
export async function POST(req: Request) {
  try {
    const admin = await requireAdmin(),
      input = await readJson(req);
    if (typeof input.collecting === "boolean") {
      await requireAdmin(true);
      const result = await transaction(async (db) => {
        // Insert a row before locking so the first update and all later toggles serialize.
        await db
          .prepare(
            "INSERT IGNORE INTO settings(`key`,value) VALUES('dues_collection_start','')",
          )
          .run();
        const row = await db
          .prepare(
            "SELECT value FROM settings WHERE `key`='dues_collection_start' FOR UPDATE",
          )
          .first<{ value: string }>();
        const start = input.collecting ? row?.value || today() : "";
        await putSetting("dues_collection_start", start, db);
        if (start !== row?.value)
          await audit(
            admin.email,
            input.collecting
              ? "dues.collection_started"
              : "dues.collection_paused",
            start,
            db,
          );
        return start;
      });
      return Response.json({
        message: result
          ? "Dues collection starts on " + result + " (Lagos time)."
          : "Dues collection paused.",
      });
    }
    for (const plan of plans)
      if (
        !Number.isInteger(Number(input[plan])) ||
        Number(input[plan]) < 0 ||
        Number(input[plan]) > 10000000
      )
        throw new HttpError(
          "Each plan must be a whole naira amount between 0 and 10000000. Zero disables that plan.",
        );
    const grace = Number(input.graceDays);
    if (!Number.isInteger(grace) || grace < 0 || grace > 90)
      throw new HttpError("Grace period must be 0–90 days");
    await transaction(async (db) => {
      for (const plan of plans)
        await putSetting("dues_" + plan, String(Number(input[plan])), db);
      await putSetting("dues_grace_days", String(grace), db);
      await db
        .prepare(
          "INSERT INTO audit_logs(id,actor,action,target,created_at) VALUES(?,?,?,?,?)",
        )
        .bind(
          crypto.randomUUID(),
          admin.email,
          "dues.settings_updated",
          "",
          new Date().toISOString(),
        )
        .run();
    });
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
