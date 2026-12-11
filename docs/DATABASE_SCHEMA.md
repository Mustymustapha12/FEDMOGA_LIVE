# Database schema

`server/schema.ts` defines InnoDB tables with utf8mb4. `server/database.ts` runs the `CREATE TABLE IF NOT EXISTS` statements on first database use and uses mysql2 for parameterized operations. This bootstrap creates missing tables. Existing table changes require a separately planned migration. The deployed schema, indexes and engine version have not been inspected.

| Table | Purpose and relationships |
| --- | --- |
| `settings` | Key/value configuration, including encrypted Paystack secrets. |
| `admins`, `sessions` | Unique admin emails, roles and auth versions. Session token hashes reference admins with delete cascade. |
| `payments` | Payer identity, unique internal transaction reference, test/live mode, fee and kobo amount, payment state, completion flag, continuation token hash/ciphertext and expiry. |
| `manual_payments` | One approval per registration payment with a unique external reference, approver and timestamp. Deleting the payment cascades here. |
| `checkout_links` | One provider authorization URL per payment. Deleting the payment cascades here. |
| `registrations` | Unique payment ID and registration number, JSON form answers in LONGTEXT. The payment foreign key has no delete cascade. |
| `members` | One member per registration, unique email plus mode, account credentials, status inputs, plan and paid-through date. Deleting the registration cascades here. |
| `member_sessions`, `member_tokens` | Hashed credentials for sessions and account activation/reset. Both cascade when the member is deleted. |
| `dues_payments` | Member payment references, source, plan, amount and actual charge in kobo, status and covered dates. Internal and applicable external references are unique. Member deletion cascades into financial history. |
| `email_jobs` | Unique dedupe key, encrypted payload, retry state and optional member/payment links. Deleting a linked parent cascades. |
| `audit_logs`, `rate_limits` | Recorded actions and throttling counters. |

Event timestamps are stored as UTC ISO strings. Dues coverage dates are date-only values interpreted using the Lagos calendar. Preserve both types. Before imposing new identity uniqueness, inventory duplicates against an authorized read-only dataset and review historical collisions with their payment and registration relationships. No historical merge or deletion is approved. Deactivate accounts while retaining their parent rows.
