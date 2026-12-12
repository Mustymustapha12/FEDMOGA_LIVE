import { activeRecord } from "./active-records";
import type { Admin } from "./auth";
import { audit, database, transaction } from "./database";
import { HttpError } from "./security";

export const revokedAdminPassword = "revoked";

export async function lockAdminAccounts(
  db: ReturnType<typeof database>,
  actor: Admin,
) {
  const { results } = await db
    .prepare(
      `SELECT id,email,role,active,auth_version,password_hash=? AS revoked FROM admins WHERE ${activeRecord("admin", "admins.id")} ORDER BY id FOR UPDATE`,
    )
    .bind(revokedAdminPassword)
    .all<Admin & { revoked: number }>();
  const current = results.find((row) => row.id === actor.id);
  if (
    !current?.active ||
    current.auth_version !== actor.auth_version ||
    current.role !== actor.role
  )
    throw new HttpError(
      "Your administrator permissions changed. Sign in again.",
      403,
    );
  return results;
}

export async function deactivateAccount(
  actor: Admin,
  input: Record<string, unknown>,
) {
  const { type, id, confirmation } = input;
  if (
    (type !== "member" && type !== "admin") ||
    typeof id !== "string" ||
    !/^[A-Za-z0-9_-]{1,36}$/.test(id)
  )
    throw new HttpError("Choose a valid account");
  const target = type + ":" + id;
  try {
    await transaction(async (db) => {
      if (type === "admin") {
        if (actor.role !== "SUPER_ADMIN") {
          if (id === actor.id)
            throw new HttpError("You cannot deactivate your own account.", 403);
          throw new HttpError(
            "Only Super Admin can deactivate administrator accounts.",
            403,
          );
        }
        const users = await lockAdminAccounts(db, actor);
        const user = users.find((row) => row.id === id);
        if (!user) throw new HttpError("Administrator account not found", 404);
        if (
          user.role === "SUPER_ADMIN" &&
          user.active &&
          users.filter((row) => row.active && row.role === "SUPER_ADMIN")
            .length <= 1
        )
          throw new HttpError(
            "The last active Super Admin must remain active.",
            409,
          );
        if (id === actor.id)
          throw new HttpError("You cannot deactivate your own account.", 403);
        if (confirmation !== user.email)
          throw new HttpError(
            "Type the selected administrator's email to confirm.",
          );
        if (!user.active && user.revoked)
          throw new HttpError(
            "This administrator account is already deactivated.",
            409,
          );
        await db
          .prepare(
            "UPDATE admins SET active=0,password_hash=?,auth_version=auth_version+1 WHERE id=?",
          )
          .bind(revokedAdminPassword, id)
          .run();
        await db
          .prepare("DELETE FROM sessions WHERE admin_id=?")
          .bind(id)
          .run();
      } else {
        const current = await db
          .prepare(
            "SELECT role,active,auth_version FROM admins WHERE id=? FOR UPDATE",
          )
          .bind(actor.id)
          .first<Admin>();
        if (
          !current?.active ||
          current.auth_version !== actor.auth_version ||
          current.role !== actor.role
        )
          throw new HttpError(
            "Your administrator permissions changed. Sign in again.",
            403,
          );
        const member = await db
          .prepare(
            `SELECT email FROM members WHERE id=? AND ${activeRecord("member", "members.id")} FOR UPDATE`,
          )
          .bind(id)
          .first<{ email: string }>();
        if (!member) throw new HttpError("Member account not found", 404);
        if (member.email.toLowerCase() === actor.email.toLowerCase())
          throw new HttpError(
            "You cannot deactivate an account using your own sign-in email.",
            403,
          );
        if (confirmation !== member.email)
          throw new HttpError("Type the selected member's email to confirm.");
        const now = new Date().toISOString();
        await db
          .prepare(
            "UPDATE members SET enabled=0,password_hash=NULL,auth_version=auth_version+1 WHERE id=?",
          )
          .bind(id)
          .run();
        await db
          .prepare("DELETE FROM member_sessions WHERE member_id=?")
          .bind(id)
          .run();
        await db
          .prepare(
            "UPDATE member_tokens SET used_at=? WHERE member_id=? AND used_at IS NULL",
          )
          .bind(now, id)
          .run();
      }
      await audit(actor.email, "account.deactivation.succeeded", target, db);
    });
  } catch (error) {
    if (error instanceof HttpError)
      await audit(actor.email, "account.deactivation.denied", target);
    throw error;
  }
}
