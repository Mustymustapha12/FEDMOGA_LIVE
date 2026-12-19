import nodemailer from "nodemailer";
import { readFile } from "node:fs/promises";
import { brandedMail } from "./mail-branding";
import { appOrigin, HttpError } from "./security";
import { database } from "./database";
import { effectiveSmtp, type SmtpConfig } from "./smtp-settings";
export async function sendContinuation(
  reference: string,
  token: string,
  force = false,
) {
  const p = await database()
    .prepare(
      "SELECT email,email_sent_at,completed FROM payments WHERE reference=?",
    )
    .bind(reference)
    .first<{
      email: string;
      email_sent_at: string | null;
      completed: number;
    }>();
  if (!p || p.completed || (!force && p.email_sent_at)) return;
  const mail = brandedMail(
    p.email,
    "Complete your FEDMOGA registration",
    "Your registration payment is confirmed",
    [
      "Complete your registration using this private, single-use link.",
      "Reference: " + reference,
      "This link expires after 30 days. Do not share it.",
    ],
    appOrigin() + "/?continue=" + encodeURIComponent(token),
    "Complete registration",
  );
  await sendEmail(
    p.email,
    "Complete your FEDMOGA registration",
    `Your payment has been verified.\n\nComplete your registration using this private, single-use link:\n${appOrigin()}/?continue=${encodeURIComponent(token)}\n\nReference: ${reference}\nThe link expires after 30 days. Do not share it.\n\nFEDMOGA — Knowledge, Discipline and Unity`,
    mail.html,
  );
  await database()
    .prepare("UPDATE payments SET email_sent_at=? WHERE reference=?")
    .bind(new Date().toISOString(), reference)
    .run();
}

export async function emailConfiguration() {
  try {
    const { config, missing } = await effectiveSmtp();
    return { configured: !!config, missing };
  } catch {
    return {
      configured: false,
      missing: ["SMTP configuration or encryption key"],
    };
  }
}

function transportFor(config: SmtpConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.encryption === "tls",
    requireTLS: config.encryption === "starttls",
    tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
    auth: { user: config.username, pass: config.password },
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

export class MailDeliveryError extends HttpError {
  constructor(
    message: string,
    public outcome: "retry" | "failed" | "uncertain",
  ) {
    super(message, 503);
  }
}

function smtpError(error: unknown) {
  if (error instanceof HttpError) return error;
  const detail = error as {
    code?: string;
    responseCode?: number;
    command?: string;
  } | null;
  const code = detail?.code;
  const responseCode = detail?.responseCode ?? 0;
  const connectionFailure =
    ["ECONNREFUSED", "EAI_AGAIN", "EDNS"].includes(code || "") ||
    (["ECONNECTION", "ETIMEDOUT"].includes(code || "") &&
      detail?.command === "CONN");
  const outcome =
    (responseCode >= 400 && responseCode < 500) || connectionFailure
      ? "retry"
      : responseCode >= 500 ||
          ["EAUTH", "EENVELOPE", "ETLS"].includes(code || "")
        ? "failed"
        : "uncertain";
  return new MailDeliveryError(
    code === "EAUTH"
      ? "Email authentication failed. Check the SMTP credentials."
      : code === "EENVELOPE"
        ? "Email sender or recipient was rejected. Check the mailbox and sender settings."
        : "Unable to reach or use the mail server. Check the SMTP host, port and TLS settings.",
    outcome,
  );
}

export async function verifySmtp(config: SmtpConfig) {
  const transport = transportFor(config);
  try {
    await transport.verify();
  } catch (error) {
    throw smtpError(error);
  } finally {
    transport.close();
  }
}

export async function sendEmail(
  to: string,
  subject: string,
  text: string,
  html?: string,
  badge?: Buffer,
) {
  const { config, missing } = await effectiveSmtp();
  if (!config)
    throw new HttpError("Configure email delivery: " + missing.join(", "), 503);
  const transport = transportFor(config);
  try {
    let brandedHtml =
      html || brandedMail(to, subject, subject, text.split("\n\n")).html;
    if (!brandedHtml.includes("cid:fedmoga-logo"))
      brandedHtml = brandedHtml.replace(
        /<body([^>]*)>/i,
        '<body$1><div style="padding:24px;background:#125333"><img src="cid:fedmoga-logo" width="80" height="80" alt="FEDMOGA logo"></div>',
      );
    const logo = await readFile(process.cwd() + "/public/logo.jpg");
    const result = await transport.sendMail({
      from: config.senderName
        ? { name: config.senderName, address: config.senderEmail }
        : config.senderEmail,
      to,
      subject,
      text,
      html: brandedHtml,
      attachments: [
        ...(badge
          ? [
              {
                filename: "FEDMOGA-membership-badge.pdf",
                content: badge,
                contentType: "application/pdf",
              },
            ]
          : []),
        {
          filename: "fedmoga-logo.jpg",
          content: logo,
          contentType: "image/jpeg",
          cid: "fedmoga-logo",
          contentDisposition: "inline",
        },
      ],
    });
    if (!result.accepted?.length || result.rejected?.length)
      throw new HttpError(
        "The email server rejected the recipient. Check the mailbox and sender settings.",
        503,
      );
  } catch (error) {
    throw smtpError(error);
  } finally {
    transport.close();
  }
}
