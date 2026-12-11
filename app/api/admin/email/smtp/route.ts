import { errorResponse, requireAdmin } from "../../../../lib";
import { audit } from "../../../../../server/database";
import { sendEmail, verifySmtp } from "../../../../../server/email";
import {
  HttpError,
  rateLimit,
  readJson,
  validEmail,
} from "../../../../../server/security";
import {
  effectiveSmtp,
  recordSmtpResult,
  smtpCandidate,
  smtpSummary,
} from "../../../../../server/smtp-settings";

export async function GET() {
  try {
    await requireAdmin(true);
    return Response.json(await smtpSummary(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireAdmin(true);
    const input = await readJson(req);
    const action = input.action;
    if (action !== "save" && action !== "test" && action !== "send")
      throw new HttpError("Choose a valid SMTP action.");
    await rateLimit(
      "smtp:" + action + ":" + actor.id,
      action === "send" ? 3 : 10,
      3600_000,
    );
    let recordedFailure = false;
    try {
      const current = await effectiveSmtp();
      if (action === "save") {
        const candidate = smtpCandidate(
          input,
          current.source === "saved" ? current.config : null,
        );
        await verifySmtp(candidate.config);
        await recordSmtpResult(
          actor,
          current.revision,
          true,
          candidate.cipher,
        );
      } else if (action === "test") {
        if (!current.config)
          throw new HttpError("Save or configure SMTP first.", 503);
        try {
          await verifySmtp(current.config);
        } catch (error) {
          await recordSmtpResult(actor, current.revision, false);
          recordedFailure = true;
          throw error;
        }
        await recordSmtpResult(actor, current.revision, true);
      } else {
        const recipient =
          typeof input.recipient === "string" ? input.recipient.trim() : "";
        if (!validEmail(recipient))
          throw new HttpError("Enter one valid test recipient email.");
        await sendEmail(
          recipient,
          "FEDMOGA SMTP test",
          "The mail server accepted this FEDMOGA test message.",
        );
        await audit(actor.email, "smtp.send.succeeded");
      }
    } catch (error) {
      // A failed connection test is already recorded alongside its connection status.
      if (!recordedFailure)
        await audit(actor.email, "smtp." + action + ".failed");
      throw error;
    }
    return Response.json(await smtpSummary(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
