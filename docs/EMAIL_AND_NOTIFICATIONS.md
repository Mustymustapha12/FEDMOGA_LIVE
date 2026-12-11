# Email and notifications

`server/email.ts` sends through Nodemailer with environment-provided SMTP. Port 465 uses implicit TLS. Other ports require TLS upgrade. Messages use plain text and branded HTML, with an embedded logo. Registration continuation can be sent directly. Registration can also process one queued job when SMTP is configured. The existing SMTP test sends to the signed-in Super Admin's address. Member account links, dues receipts and reminders use the durable mail job queue.

`server/mail-jobs.ts` stores encrypted job payloads with unique dedupe keys, processing leases, attempts, retry timing and outcomes. The scheduler workflow calls `/api/jobs/run` every ten minutes when enabled and configured. It uses a bearer secret. SMTP acceptance records provider acceptance, while inbox delivery must be verified separately. Keep scheduling off in staging until the target and mail sink are verified. Use a mail sink even with scheduling off when exercising actions that can send immediately.

The current scheduled reminder can run ahead of the due date. The manual dues action uses a fresh key and does not check for outstanding dues. The planned workflow requires eligibility at send time, a preview/count and explicit bulk confirmation, deduplication, and audit and retry status for each recipient.

SMTP credentials currently come from environment variables. Planned Super Admin settings include server-enforced access, encrypted storage, a masked saved password, connection and delivery test controls, last successful test and audit history. Keep secret values out of API responses and logs. Document key recovery before enabling the feature.
