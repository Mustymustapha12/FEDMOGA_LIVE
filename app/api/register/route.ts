import { sendMemberBadge } from "../../../server/member-badge";
import { activeRecord } from "../../../server/active-records";
import { processMailJobs } from "../../../server/mail-jobs";
import { emailConfiguration } from "../../../server/email";
import { createMemberForRegistration } from "../../../server/members";
import { errorResponse, setting, hashToken, encryptToken } from "../../lib";
import { readJson, HttpError } from "../../../server/security";
import {
  assertRegistrationAvailable,
  registrationTransaction,
} from "../../../server/registration-duplicates";
import { defaultSections, validateAnswers } from "../../../server/form";
export async function POST(req: Request) {
  try {
    const { paymentId, answers, token } = await readJson(req);
    if (
      typeof paymentId !== "string" ||
      typeof token !== "string" ||
      !/^[a-f0-9]{64}$/.test(token)
    )
      throw new HttpError("A verified payment link is required", 403);
    const raw = await setting("form"),
      sections = raw ? JSON.parse(raw).sections : defaultSections;
    const result = await registrationTransaction(async (db) => {
      const p = await db
        .prepare(
          `SELECT id,full_name,phone,email,completed,token_hash,token_expires_at,status,mode FROM payments WHERE id=? AND ${activeRecord("payment", "payments.id")} FOR UPDATE`,
        )
        .bind(paymentId)
        .first<{
          id: string;
          email: string;
          full_name: string;
          phone: string;
          completed: number;
          token_hash: string | null;
          token_expires_at: string | null;
          status: string;
          mode: string;
        }>();
      if (
        !p ||
        p.completed ||
        p.status !== "SUCCESS" ||
        !p.token_hash ||
        (await hashToken(token)) !== p.token_hash ||
        !p.token_expires_at ||
        new Date(p.token_expires_at) <= new Date()
      )
        throw new HttpError(
          "This payment link is invalid, expired or already used",
          403,
        );
      const clean = validateAnswers(
          sections,
          {
            ...(answers &&
            typeof answers === "object" &&
            !Array.isArray(answers)
              ? answers
              : {}),
            fullName: p.full_name,
            email: p.email,
            phone: p.phone,
          },
          p.email,
        ),
        id = crypto.randomUUID(),
        number =
          "FEDMOGA-" +
          (p.mode === "test" ? "TEST-" : "") +
          new Date().getUTCFullYear() +
          "-" +
          crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
      await assertRegistrationAvailable(
        db,
        p.mode,
        {
          name: p.full_name,
          email: p.email,
          phone: p.phone,
        },
        p.id,
      );
      await db
        .prepare(
          "INSERT INTO registrations(id,payment_id,number,answers,created_at) VALUES(?,?,?,?,?)",
        )
        .bind(
          id,
          paymentId,
          number,
          JSON.stringify(clean),
          new Date().toISOString(),
        )
        .run();
      const member = await createMemberForRegistration(id, db);
      await db
        .prepare(
          "UPDATE payments SET completed=1,token_hash=NULL,token_cipher=NULL,token_expires_at=NULL WHERE id=?",
        )
        .bind(paymentId)
        .run();
      return { id, number, memberId: member.memberId };
    });
    let badgeSent = false;
    if (result.memberId) {
      try {
        badgeSent = await sendMemberBadge(result.memberId);
      } catch {
        console.error("Registration badge email submission failed");
      }
    }
    if ((await emailConfiguration()).configured) {
      try {
        await processMailJobs(1);
      } catch {
        console.error("Account email queued for retry");
      }
    }
    let badgeUrl: string | undefined;
    if (result.memberId) {
      try {
        const preview = await encryptToken(
          JSON.stringify({
            purpose: "registration-badge-preview",
            id: result.memberId,
            expires: Date.now() + 10 * 60_000,
          }),
        );
        badgeUrl = "/api/member/badge?preview=" + encodeURIComponent(preview);
      } catch {
        /* Registration remains complete if a preview cannot be issued. */
      }
    }
    return Response.json(
      { id: result.id, number: result.number, badgeSent, badgeUrl },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
