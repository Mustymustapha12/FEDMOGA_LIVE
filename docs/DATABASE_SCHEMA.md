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

## Registration identity and duplicate reviews

The schema separates payer email/phone/name from registration form answers and member account email/phone/name. Admin accounts have independent IDs and an email unique within `admins`. Members are linked through unique `registration_id` and unique `(email, mode)`. Payment references, continuation hashes, manual external references, registration numbers and a registration's payment ID already have uniqueness constraints. Neither payer email nor phone has a corresponding unique key.

Phase 5 requires no DDL or backfill. The application serializes reservation, completion and manual receipt writes using a schema-scoped MySQL named lock on the same connection as the write transaction. The lock is obtained before the transaction starts, released after commit or rollback, and is separate from the payment row lock used at completion. Provider calls occur outside the lock. The existing audit table appends duplicate outcomes with the actor, timestamp and a deterministic hash of the two payment IDs. Reviews do not rewrite historical rows. This guard assumes application writers share the same writable MySQL server and participate in the lock. Mode-scoped candidate evaluation scans existing identities without an indexed normalized projection.

## Membership query scope

The admin member list joins members to their registration as before and classifies the existing Lagos status in SQL using bound inclusive grace cutoffs. The count and page share the same filter predicates and transaction snapshot. Paid amounts sum successful dues rows per member in the selected mode, using recorded fees in kobo. Pending rows are counted separately and contribute zero to paid totals. Coverage is derived from successful rows with stored dates. The renewal ledger joins each dues row to its owning member and retains its provider or external bank reference. The new listing and ledger require no DDL, indexes, or backfill. The queries were exercised on MySQL 8.4 staging.

## Account deactivation and SMTP settings

No new tables or columns were added. Deactivation retains the existing `admins` and `members` rows, changes active/enabled flags and revokes credentials. Only the target's authentication session rows are removed. Unused member token rows are retained with a consumption timestamp. Foreign keys remain intact and the deactivation transaction never invokes parent deletion. Audit targets identify the account type and ID.

The `settings` row `smtp_configuration` holds a revision and an AES-256-GCM encrypted SMTP configuration envelope, including authentication credentials. `smtp_connection_test` stores connection result and timestamps by revision. The separate SMTP key lives in the server secret store. SMTP changes and tests append scoped events to the existing audit table without recording credentials or message recipients.

## Phase 8 additive tables

`bank_transfer_submissions` stores an intake record keyed by mode and external reference, with the reported amount/date and submitting administrator. Approval writes the existing payment and manual approval rows and records the payment ID on the submission in the same transaction. Pending intake contributes zero to confirmed balances. Superseded intake stays available for audit.

`dues_reminder_tracking` stores the daily dedupe key, member and recipient snapshot, initiating administrator or scheduler, kind, plan, amount and date, eligibility fingerprint, and queue/attempt times. It joins `email_jobs` by the existing unique dedupe key. These tables do not cascade from financial or membership tables. If an older sanctioned synthetic cleanup removes the job, the reminder record shows that its queue data is unavailable. See the [data and recovery plan](PHASE_8_DATA_PLAN.md).

## Duplicate consolidation

An additive `registration_consolidations` table maps original payment IDs to one primary payment ID and holds the reviewed profile separately. Original registration answers, member credentials, payment references, dues, and renewal history retain their existing ownership. The payment foreign keys only remove consolidation metadata if the existing authorized test-data cleanup deletes a source payment. Review and consolidation audit entries remain in `audit_logs`.

Before production rollout, verify a restorable backup, initialize the additive table using the existing schema initializer, and check the table definition and application grants. Application rollback can leave the additive table in place. Use only synthetic records to rehearse initialization and rollback.

## Recycle bin

The recycle bin uses additive archive tables in the same database. A batch stores the initiating account, selected entry and archive timestamp. Separate item rows keep a credential-free snapshot of the records hidden by the batch. The original relational rows remain available to the ledger and for restoration. Reports use the active-record scope. Restoring a batch releases only that batch's exclusions.

Rehearse table creation and restore on a disposable database before rollout. Back up both archive tables with the ledger. An older application revision does not understand the exclusions, so rollback requires keeping reviewer access restricted until archived visibility has been reconciled.

The Recycle Bin can search saved archive snapshots and filter by record type. Archived details display the values recorded when the archive was created, including captured form answers and linked record snapshots. Missing values in older snapshots cannot be recovered from the snapshot. Credentials and payment tokens are excluded from the stored snapshot.

**Permanent personal-data removal** is a Super Admin action for an archived registration with a linked member. Confirm the registration number. The transaction replaces identifying details on retained member and payment rows, clears form answers, removes login sessions, reset credentials and supplemental contacts, clears linked email payloads, and removes matching archived snapshots. Bank submissions linked by approved payment and reminder tracking are redacted. The original financial rows, references, payment dates, amounts and administrator audit history are retained. The `member_erasures` table records the registration and dues amounts in kobo at removal. The audit event records the acting administrator and retained record IDs. Consolidated profiles need separate review before this action can proceed. External copies, delivered emails, backups and separate unlinked records require their own retention handling.

`member_contacts` stores append-only supplemental email addresses and phone numbers per member. They are unverified and do not participate in sign-in, payment recovery or badge delivery. Both tables are additive and are created by the existing schema initializer.
