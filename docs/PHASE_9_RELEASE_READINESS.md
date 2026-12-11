# Phase 9 QA and release-readiness report

**Verdict — Not ready for production release.** Resolve the registration navigation and workflow gaps and complete the release gates in this report before requesting deployment approval.

| Revision | Verified Git reference |
| --- | --- |
| Production source baseline, remote `main` | `2b3ca6ddbabbb8b6fd4438596fa0dd8a38f7f4b5` |
| Accepted development input | `d0bd6054ab03f359c40ae79e1d3957fdf2b35da5` |
| Audited candidate | Commit containing this report on `codex/admin-improvements` |

The deployed runtime revision is unverified. The baseline above is the original production **source** reference. Release checks used a disposable loopback MySQL database, synthetic data, a capture-only TLS SMTP sink and mocked Paystack responses. The scheduled endpoint rejected an unauthenticated request with HTTP 401.

## Branch changes

- Registration and membership record Views now resolve exact IDs through administrative endpoints. Duplicate review shows matching evidence and preserves historical records. Checkout, completion and manual approval share a serialization lock for identity checks. The continuation workflow retains its existing credentials and expiry.
- Membership administration adds list and renewal APIs, filtered cohorts, pagination, profile actions and recorded payment history. Dues prices, Lagos calendar boundaries, early-renewal and grace calculations retain the baseline rules.
- Administrative deactivation preserves records, invalidates sessions and enforces hierarchy and self-removal protections. The dedicated action also protects the last active Super Admin. SMTP administration is Super Admin-only. Saved credentials use an independent authenticated-encryption key and deployment allowlist.
- Reporting adds registration, membership and payment views, query-backed filters, summaries and full CSV streaming. Manual bank-transfer intake tracks awaiting approval and links a later approval to the ledger. Reminder previews bind eligible recipients to the administrator, amount and a finite confirmation period. Tracking and queue state record deduplication, skips, submission, failures and retries.
- Environment changes add saved SMTP key, previous key and endpoint allowlist configuration. Documentation covers setup, staged recovery, permissions, workflows, limitations, testing and release operations. Phase 9 updates Next.js and Nodemailer, including corresponding lockfile dependencies.
- The payment and authentication modules retaining baseline logic were reviewed separately from the new reporting and administrative consumers. No historical payment data was generated from missing provider events.

## Security and release findings

| Severity | Component | Finding and disposition |
| --- | --- | --- |
| Critical, remediated | Next.js | npm reported a critical aggregate for the old 16.3.8 pin. Updated to 16.5.1 and reran the package audit. Advisory applicability varies by framework feature. |
| High | Operations | Actual deployment revision, schema drift, restore duration, production secret provision, scheduler ownership and Paystack production callback configuration require operator evidence before release. |
| High | Registration operations | The sidebar still exposes Paid Registrations, Pending Payment, Paid — Finish Registration, Payment History and Approve Previous Payment separately. The requested All Registrations and Pending & Incomplete workspaces and integrated operational filter experience are outstanding. Reports cover combined reporting filters. Complete and retest the approved navigation and workflow in a scoped correction. |
| Medium, remediated | Nodemailer | Updated to 10.1.4 for address-parser recipient handling advisories. Verify mail submission with the capture-only test sink. |
| Medium | Public API abuse controls | JSON and webhook routes check body length, but the actual body is read before checking when the client omits the length header. Require an ingress body cap and review request budgets. MySQL rate counters limit selected actions. Monitor shared keys, request saturation and expiration housekeeping. |
| Medium | Reporting and identity scale | Prepared parameters and finite filter choices protect value handling. Leading-wildcard searches, grouping, sorting and deep offsets can scan substantial data. Duplicate prevention scans and normalizes identity rows while holding a mode-independent schema lock. Instrument before release and measure peak volume before widening usage. |
| Medium | Retention and downgrade | Reminder tracking and transfer intake use application-enforced links. Existing registration-to-member cascades remain. Restrict destructive maintenance to authorized isolated procedures, reconcile tracked jobs before returning to older workers and retain new tables on application rollback. |
| Low | Browser hardening | Headers include frame denial, no-sniff, referrer and permissions restrictions. App configuration does not define a CSP. Verify ingress-level HTTPS and HSTS and evaluate CSP in report-only mode before enforcement. React renders inspected record values as text. |
| Informational | Payment history | Unpersisted historical provider failures can still read as pending. Manual intake only covers registration transfers. Reporting preserves stored facts and distinguishes pending attempts from successful payments. |
| Informational | Mail | SMTP success means accepted for submission. Delivery and reads are unavailable. Manual previews cap selection at 100. Use narrower filters for current campaigns. A larger campaign requires a separate queue design with persisted preview snapshots, resume checkpoints, rate caps and audit reconciliation. |

The administrative API uses backend role checks. State-changing JSON handlers enforce the configured origin, without trusting forwarded headers. Sessions are hashed, expiring and tied to an active account and authentication version. Passwords use salted scrypt. Continuation credentials are hashed, encrypted where recoverable and consumed atomically. Stored SMTP credentials and tokens are excluded from report and audit responses. SMTP endpoint matching depends on operator-controlled DNS and egress configuration. The legacy environment-provided SMTP fallback is trusted deployment configuration.

## Payment and schema audit

Registration verification validates the provider reference, identity, currency, mode and amount before a guarded transition. Signed webhooks validate the raw body with timing-safe HMAC comparison. Dues finalization locks the member and dues row and returns an already-successful row on replay. The registration and dues ledgers have separate unique reference columns. Approval retains the manual external reference and actor; awaiting submissions do not contribute to successful totals. One registration reporting row represents a payment/checkout or a standalone submitted transfer. It may not represent a unique person.

The complete source DDL difference is the two additive definitions in `server/schema.ts`. `bank_transfer_submissions` adds a primary key on ID, unique approved-payment linkage, a unique mode/external-reference pair and a mode/open-status lookup index. `dues_reminder_tracking` adds its deduplication primary key and a mode/queued-date index. No baseline columns, indexes or foreign keys changed. The two new tables add no foreign-key constraints. The initializer runs sequential idempotent create statements and retries after initialization failure. It does not reconcile schema drift.

## Release procedure

Use the [production checklist](PRODUCTION_RELEASE_CHECKLIST.md) and [backup runbook](BACKUP_AND_RECOVERY.md). The release waits for explicit approval. Domain migration is outside this release.

## Verification record

| Check | Observed result |
| --- | --- |
| Candidate build and types | `npm run build` and `npm run typecheck` passed with Next.js 16.5.1. |
| Dependency advisory check | `npm audit --audit-level=moderate` reported zero vulnerabilities after the upgrades. |
| Complete regression | 30 passed, zero failures and zero skips on freshly initialized `fedmoga_test`. The earlier attempt against a reused database had eight failures from persisted test configuration, fixtures and rate-limit state. Use a fresh disposable instance for a complete run. |
| Authentication and roles | HTTP tests covered Admin, Super Admin, Member and visitor access, origin enforcement, login, logout, credential revocation and deactivation. V2 covered activation, expired account links and reset. Dedicated clock-driven HTTP session expiration was not run. |
| Payments and membership | Mocked verification and signed webhook, replay, single-use continuation, duplicate prevention, manual approval, record ownership, Lagos calendar boundaries, renewal and grace rules passed. A real provider sandbox callback was outside the mocked run. |
| Reports | Filtered registration fixture reconciled all 509 export rows. Membership fixture reconciled all 28 export rows. Payment reconciliations excluded unapproved intake, retained approval references and protected CSV cells against formula injection. |
| Mail | The TLS sink verified connection tests and queued mail; tested encrypted storage, sanitized API responses, endpoint allowlisting, safe failed saves, audit tracking, transient retry and permanent failure. Reminder tests rechecked eligibility and prevented same-day duplicate queueing. |
| Fresh and upgrade database initialization | Scratch runtime initialized 16 tables. Applying candidate DDL to the 14-table Phase 7 staging schema copy produced 16 tables. Running DDL twice on the restored copy preserved normalized full-dump hashes. A scoped account with CREATE but without REFERENCES failed initialization. |
| Backup, restoration and rollback | Checksummed snapshot restored locally and matched the source. The restored copy held 82 registrations, 75 members, 604 registration payment attempts, 14 dues payment rows, 9 linked approvals, 1 intake row, 5 reminder tracking records and 59 audit events. Checked reference duplicates, orphaned links and continuation data on completed records all counted zero. The rollback of a synthetic registration deletion reproduced the full dump hash. |
| Synthetic performance | Registration report returned 25 of 10,000 filtered matches in 124 ms. The full keyed CSV stream returned 10,000 data rows in 1,631 ms. One local sample with no concurrent traffic measures code-path behavior. Production-sized membership joins, concurrent exports, duplicate contention and peak worker throughput remain unmeasured. |
| Browser QA | Chrome at 1440, 820 and 390 CSS pixels exercised sign-in, all 14 current sidebar destinations, keyboard opening of sidebar groups, report page loads, registration and member CSV downloads, document overflow checks, keyboard focus restoration and viewport bounds for both record dialogs, entry to duplicate review and SMTP settings, and sign-out followed by an HTTP 401. Reminder flow has functional HTTP coverage. Public registration, screen-reader announcements, and loading, validation and injected-error states were not systematically exercised in the browser at all three widths. |

## Documentation and maintenance audit

The maintained README, AGENTS and topic guides point to the current deployment and recovery runbooks. The old root V2 deployment notes are historical. The remaining overlapping UI is deliberate pending navigation alignment. The older operational registration search and CSV in `app/member-report.tsx` still serve the Paid Registrations workspace. Reports & Export uses the authoritative server-backed implementation. Compatibility and legacy UI paths were retained. No unrelated repository files or generated data were identified in the change inventory.

## Complete change inventory

Paths are relative to the repository root. A means added and M means modified, compared with the verified baseline.

```text
M	.env.example
A	AGENTS.md
M	DEPLOYMENT_V2.md
M	README.md
A	app/account-management.tsx
M	app/admin-navigation.tsx
A	app/admin-record-view.tsx
A	app/admin-reports.tsx
A	app/api/admin/accounts/route.ts
A	app/api/admin/dues/reminders/route.ts
A	app/api/admin/dues/renewals/route.ts
M	app/api/admin/email/process/route.ts
A	app/api/admin/email/smtp/route.ts
M	app/api/admin/members/action/route.ts
A	app/api/admin/members/detail/route.ts
A	app/api/admin/members/list/route.ts
M	app/api/admin/payments/manual/route.ts
M	app/api/admin/payments/resend/route.ts
A	app/api/admin/registrations/detail/route.ts
A	app/api/admin/registrations/duplicates/route.ts
A	app/api/admin/reports/route.ts
M	app/api/admin/settings/route.ts
M	app/api/admin/state/route.ts
M	app/api/admin/users/route.ts
M	app/api/config/route.ts
M	app/api/paystack/initialize/route.ts
M	app/api/paystack/recover/route.ts
M	app/api/register/route.ts
A	app/dues-reminders.tsx
A	app/duplicate-review.tsx
M	app/globals.css
M	app/manual-payments.tsx
A	app/member-management.tsx
M	app/membership-admin.tsx
A	app/membership-display.ts
M	app/portal.tsx
A	app/registration-identity.ts
M	app/report-data.ts
A	app/smtp-admin.tsx
A	docs/AI_DEVELOPMENT_CONTEXT.md
A	docs/BACKUP_AND_RECOVERY.md
A	docs/CHANGELOG.md
A	docs/DATABASE_SCHEMA.md
A	docs/DEPLOYMENT_GUIDE.md
A	docs/EMAIL_AND_NOTIFICATIONS.md
A	docs/ENVIRONMENT_CONFIGURATION.md
A	docs/MEMBERSHIP_WORKFLOW.md
A	docs/NAVIGATION_GUIDE.md
A	docs/PAYMENT_WORKFLOW.md
A	docs/PHASE_8_DATA_PLAN.md
A	docs/PHASE_9_RELEASE_READINESS.md
A	docs/PRODUCTION_RELEASE_CHECKLIST.md
A	docs/PROJECT_OVERVIEW.md
A	docs/REGISTRATION_WORKFLOW.md
A	docs/REPORTS_AND_EXPORTS.md
A	docs/STAGING_VERIFICATION.md
A	docs/SYSTEM_ARCHITECTURE.md
A	docs/TESTING_GUIDE.md
A	docs/USER_ROLES_AND_PERMISSIONS.md
M	package-lock.json
M	package.json
A	server/account-lifecycle.ts
A	server/admin-records.ts
A	server/admin-reports.ts
M	server/database.ts
A	server/dues-reminder-policy.ts
A	server/dues-reminders.ts
M	server/email.ts
M	server/form.ts
M	server/mail-jobs.ts
M	server/manual-payments.ts
A	server/membership-admin.ts
A	server/registration-duplicates.ts
M	server/reminders.ts
M	server/schema.ts
A	server/smtp-settings.ts
M	tests/aab-v2.test.ts
A	tests/admin-accounts.test.ts
M	tests/auth.test.ts
M	tests/email.test.ts
A	tests/membership-management.test.ts
A	tests/phase8-reporting.test.ts
A	tests/registration-duplicates.test.ts
A	tests/smtp-admin.test.ts
A	tests/views.test.ts
```
