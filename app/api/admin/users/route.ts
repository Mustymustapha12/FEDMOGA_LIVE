import { database, errorResponse, requireAdmin } from "../../../lib";
import {
  readJson,
  hashPassword,
  validatePassword,
  validEmail,
  HttpError,
} from "../../../../server/security";
import { lockAdminAccounts } from "../../../../server/account-lifecycle";
import { audit, transaction } from "../../../../server/database";
export async function POST(req: Request) {
  try {
    const actor = await requireAdmin(true),
      { email, role, password } = await readJson(req);
    if (!validEmail(email) || !["ADMIN", "SUPER_ADMIN"].includes(String(role)))
      throw new HttpError("Invalid user");
    validatePassword(password);
    const normalized = (email as string).trim().toLowerCase();
    if (
      await database()
        .prepare("SELECT id FROM admins WHERE email=?")
        .bind(normalized)
        .first()
    )
      throw new HttpError("An admin already has this email");
    await database()
      .prepare(
        "INSERT INTO admins(id,email,password_hash,role,active,created_at) VALUES(?,?,?,?,1,?)",
      )
      .bind(
        crypto.randomUUID(),
        normalized,
        await hashPassword(password),
        role,
        new Date().toISOString(),
      )
      .run();
    await audit(actor.email, "admin.created", normalized);
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
export async function PATCH(req: Request) {
  try {
    const actor = await requireAdmin(true),
      { id, role, active, password } = await readJson(req);
    if (
      typeof id !== "string" ||
      !["ADMIN", "SUPER_ADMIN"].includes(String(role)) ||
      typeof active !== "boolean"
    )
      throw new HttpError("Invalid update");
    let passwordHash: string | undefined;
    if (password !== undefined) {
      validatePassword(password);
      passwordHash = await hashPassword(password);
    }
    await transaction(async (db) => {
      const users = await lockAdminAccounts(db, actor);
      const target = users.find((u) => u.id === id);
      if (!target) throw new HttpError("User not found", 404);
      if (id === actor.id && (!active || role !== actor.role))
        throw new HttpError(
          "You cannot deactivate or demote your own account.",
          403,
        );
      if (
        target.role === "SUPER_ADMIN" &&
        target.active &&
        (role !== "SUPER_ADMIN" || !active) &&
        users.filter((u) => u.role === "SUPER_ADMIN" && u.active).length <= 1
      )
        throw new HttpError("The final Super Admin cannot be removed");
      if (target.active && !active)
        throw new HttpError(
          "Use the confirmed account deactivation action.",
          409,
        );
      if (active && target.revoked && !passwordHash)
        throw new HttpError(
          "Set a new password before reactivating this administrator.",
          409,
        );
      await db
        .prepare(
          "UPDATE admins SET role=?,active=?,auth_version=auth_version+1" +
            (passwordHash ? ",password_hash=?" : "") +
            " WHERE id=?",
        )
        .bind(role, active ? 1 : 0, ...(passwordHash ? [passwordHash] : []), id)
        .run();
      await db.prepare("DELETE FROM sessions WHERE admin_id=?").bind(id).run();
      await audit(actor.email, "admin.updated", id, db);
    });
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
