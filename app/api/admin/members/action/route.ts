import { processMailJobs } from "../../../../../server/mail-jobs";
import { lockAdminAccounts } from "../../../../../server/account-lifecycle";
import { activeRecord } from "../../../../../server/active-records";
import { database, requireAdmin, errorResponse } from "../../../../lib";
import {
  digest,
  readJson,
  HttpError,
  hashPassword,
  rateLimit,
} from "../../../../../server/security";
import { transaction, audit } from "../../../../../server/database";
import { Member, issueAccountLink } from "../../../../../server/members";
export async function POST(req: Request) {
  try {
    const admin = await requireAdmin(),
      { id, action, enabled, password, confirmation } = await readJson(req);
    if (typeof id !== "string") throw new HttpError("Invalid member");
    const m = await database()
      .prepare(
        `SELECT * FROM members WHERE id=? AND ${activeRecord("member", "members.id")} AND NOT EXISTS(SELECT 1 FROM member_erasures e WHERE e.member_id=members.id)`,
      )
      .bind(id)
      .first<Member>();
    if (!m) throw new HttpError("Member not found", 404);
    if (action === "reset-password") {
      if (typeof password !== "string" || confirmation !== m.email)
        throw new HttpError(
          "Confirm the member email and enter a new password.",
        );
      await rateLimit("admin-password-reset:" + admin.id, 20, 60_000);
      const hash = await hashPassword(password);
      await transaction(async (db) => {
        await lockAdminAccounts(db, admin);
        const member = await db
          .prepare(
            `SELECT email, enabled, email_verified_at FROM members WHERE id=? AND ${activeRecord("member", "members.id")} AND NOT EXISTS(SELECT 1 FROM member_erasures e WHERE e.member_id=members.id) FOR UPDATE`,
          )
          .bind(id)
          .first<Pick<Member, "email" | "enabled" | "email_verified_at">>();
        if (
          !member?.enabled ||
          !member.email_verified_at ||
          member.email !== confirmation
        )
          throw new HttpError(
            "Confirm an enabled member with a verified email.",
            409,
          );
        await db
          .prepare(
            "UPDATE members SET password_hash=?,auth_version=auth_version+1 WHERE id=?",
          )
          .bind(hash, id)
          .run();
        await db
          .prepare("DELETE FROM member_sessions WHERE member_id=?")
          .bind(id)
          .run();
        await db
          .prepare(
            "UPDATE member_tokens SET used_at=? WHERE member_id=? AND used_at IS NULL",
          )
          .bind(new Date().toISOString(), id)
          .run();
        await audit(admin.email, "member.password.reset", id, db);
      });
      return Response.json({
        message:
          "Member password reset. Previous sessions and reset links were revoked.",
      });
    }
    if (action === "send-activation") {
      await rateLimit("admin-activation:" + id, 3, 3600_000);
      const key = await transaction(async (db) => {
        await lockAdminAccounts(db, admin);
        const member = await db
          .prepare(
            `SELECT * FROM members WHERE id=? AND ${activeRecord("member", "members.id")} AND NOT EXISTS(SELECT 1 FROM member_erasures e WHERE e.member_id=members.id) FOR UPDATE`,
          )
          .bind(id)
          .first<Member>();
        if (!member?.enabled || member.email_verified_at)
          throw new HttpError(
            "Activation requires an enabled member whose email is unverified.",
            409,
          );
        const token = await issueAccountLink(member, "activation", db);
        await audit(admin.email, "member.activation.requested", id, db);
        return "activation:" + digest(token);
      });
      const result = await processMailJobs(1, { now: true, key });
      if (!result.sent)
        throw new HttpError(
          "Activation email submission could not be confirmed. Check email delivery in Membership Settings.",
          503,
        );
      return Response.json({
        message: "Activation email submitted to the mail server.",
      });
    }
    if (action === "activation")
      await transaction(async (db) => {
        const member = await db
          .prepare(
            `SELECT * FROM members WHERE id=? AND ${activeRecord("member", "members.id")} AND NOT EXISTS(SELECT 1 FROM member_erasures e WHERE e.member_id=members.id) FOR UPDATE`,
          )
          .bind(id)
          .first<Member>();
        if (!member?.enabled)
          throw new HttpError(
            "Enable this member before issuing a new link.",
            409,
          );
        await issueAccountLink(
          member,
          member.email_verified_at ? "reset" : "activation",
          db,
        );
      });
    else if (action === "reminder")
      throw new HttpError(
        "Preview and confirm a dues reminder before queueing it.",
        409,
      );
    else if (action === "enabled") {
      if (admin.role !== "SUPER_ADMIN" || typeof enabled !== "boolean")
        throw new HttpError("Super Admin access required", 403);
      if (!enabled)
        throw new HttpError(
          "Use the confirmed account deactivation action.",
          409,
        );
      await database()
        .prepare(
          "UPDATE members SET enabled=?,auth_version=auth_version+1 WHERE id=?",
        )
        .bind(enabled ? 1 : 0, m.id)
        .run();
    } else throw new HttpError("Unknown action");
    await audit(admin.email, "member." + action, m.id);
    return Response.json({
      message:
        action === "enabled"
          ? "Member access updated"
          : "Email queued for delivery",
    });
  } catch (e) {
    return errorResponse(e);
  }
}
