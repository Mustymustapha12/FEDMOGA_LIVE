import { requireAdmin, errorResponse } from "../../../../lib";
import { readJson, rateLimit } from "../../../../../server/security";
import { audit } from "../../../../../server/database";
import { processMailJobs } from "../../../../../server/mail-jobs";

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req);
    await rateLimit("admin-mail-process:" + admin.id, 12, 60_000);
    const failedOnly = body.retryFailed === true;
    const result = await processMailJobs(5, { now: true, failedOnly });
    await audit(
      admin.email,
      failedOnly ? "email_jobs.retry_failed" : "email_jobs.send_now",
    );
    return Response.json({
      ...result,
      message:
        result.sent || result.failed
          ? `${result.sent} submitted to the mail server. ${result.failed} unsuccessful attempts.`
          : "No eligible emails were submitted in this batch.",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
