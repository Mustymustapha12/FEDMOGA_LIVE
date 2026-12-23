import { sendEmail } from "./email";
import { readFile } from "node:fs/promises";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import QRCode from "qrcode";
import { activeTable } from "./active-records";
import { database } from "./database";
import { appOrigin } from "./security";
import { membershipStatus, today } from "./calendar";
import { duesConfig } from "./dues";
import { brandedMail, enqueueMail } from "./mail-jobs";

export const badgeMailPrefix = "member-badge:";
const badgeSource = `FROM ${activeTable("member")} m
    JOIN ${activeTable("registration")} r ON r.id=m.registration_id
    JOIN ${activeTable("payment")} p ON p.id=r.payment_id`;
const badgeEligibility =
  "p.status='SUCCESS' AND p.completed=1 AND p.mode=m.mode";
const bulkBadgePrefix = badgeMailPrefix + "bulk:";
export const badgeBatchSize = 50;

export async function badgeBatch(mode: string) {
  return database()
    .prepare(
      `SELECT m.id,m.name,m.email,COUNT(*) OVER() AS total ${badgeSource}
     LEFT JOIN email_jobs bulk_job ON bulk_job.dedupe_key=CONCAT('${bulkBadgePrefix}',m.id)
     WHERE bulk_job.id IS NULL AND m.enabled=1 AND m.mode=? AND ${badgeEligibility}
       AND m.email LIKE '%_@_%._%'
     ORDER BY m.name,m.id LIMIT ?`,
    )
    .bind(mode, badgeBatchSize)
    .all<{ id: string; name: string; email: string; total: number }>();
}

export async function queueBulkBadge(
  id: string,
  email: string,
  mode: string,
  db = database(),
) {
  const member = await badgeMember(id, db);
  if (!member?.enabled || member.email !== email || member.mode !== mode)
    return false;
  return enqueueMail(
    bulkBadgePrefix + member.id,
    badgeEmail(member),
    db,
    member.id,
  );
}

export async function badgeMember(id: string, db = database()) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
  return db
    .prepare(
      `SELECT m.id,m.name,m.email,m.enabled,m.paid_until,m.created_at,m.mode,r.number
    ${badgeSource} WHERE m.id=? AND ${badgeEligibility} AND NOT EXISTS(SELECT 1 FROM member_erasures e WHERE e.member_id=m.id)`,
    )
    .bind(id)
    .first<{
      id: string;
      name: string;
      email: string;
      enabled: number;
      paid_until: string | null;
      created_at: string;
      mode: string;
      number: string;
    }>();
}
type BadgeMember = NonNullable<Awaited<ReturnType<typeof badgeMember>>>;
export async function badgeStatus(member: BadgeMember) {
  const config = await duesConfig();
  return membershipStatus(
    member.paid_until,
    member.created_at,
    member.enabled,
    config.graceDays,
    today(),
    config.startsOn,
  );
}
function badgeEmail(member: BadgeMember) {
  return brandedMail(
    member.email,
    "Your FEDMOGA membership badge",
    "Your FEDMOGA membership badge",
    [
      "Your printable PDF badge is attached. You can also download it after signing in.",
    ],
  );
}
export async function sendMemberBadge(id: string) {
  const member = await badgeMember(id);
  if (!member?.enabled) return false;
  const mail = badgeEmail(member);
  await sendEmail(
    mail.to,
    mail.subject,
    mail.text,
    mail.html,
    await badgePdf(member),
  );
  return true;
}
export async function queueMemberBadge(id: string, db = database()) {
  const member = await badgeMember(id, db);
  if (!member?.enabled) return false;
  await enqueueMail(
    badgeMailPrefix + id + ":" + crypto.randomUUID(),
    badgeEmail(member),
    db,
    id,
  );
  return true;
}
export async function badgePdf(member: BadgeMember) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([360, 480]);
  const green = rgb(0.01, 0.29, 0.15),
    white = rgb(1, 1, 1);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const centered = (text: string, y: number, size: number, color = green) => {
    const printable = Array.from(text, (letter) => {
      try {
        bold.encodeText(letter);
        return letter;
      } catch {
        return "?";
      }
    }).join("");
    size = Math.min(
      size,
      (size * 318) / bold.widthOfTextAtSize(printable, size),
    );
    page.drawText(printable, {
      x: (360 - bold.widthOfTextAtSize(printable, size)) / 2,
      y,
      size,
      font: bold,
      color,
    });
  };
  page.drawRectangle({
    x: 0,
    y: 0,
    width: 360,
    height: 480,
    color: rgb(0.989, 0.982, 0.96),
  });
  page.drawRectangle({ x: 0, y: 0, width: 360, height: 125, color: green });
  page.drawEllipse({ x: 180, y: 119, xScale: 270, yScale: 28, color: green });
  const logo = await doc.embedPng(
    await readFile(process.cwd() + "/public/badge-crest.png"),
  );
  const logoSize = logo.scaleToFit(166, 166);
  page.drawImage(logo, {
    x: (360 - logoSize.width) / 2,
    y: 292,
    width: logoSize.width,
    height: logoSize.height,
  });
  centered("FEDMOGA MEMBER", 258, 14);
  centered(member.name, 211, 31);
  centered(
    member.number + (member.mode === "test" ? "  |  TEST" : ""),
    179,
    12,
  );
  const url = appOrigin() + "/verify-badge/" + encodeURIComponent(member.id);
  const qr = await doc.embedPng(
    await QRCode.toBuffer(url, { margin: 4, width: 400 }),
  );
  page.drawImage(qr, { x: 132, y: 35, width: 96, height: 96 });
  centered("Scan to verify", 16, 12, white);
  return Buffer.from(await doc.save());
}
