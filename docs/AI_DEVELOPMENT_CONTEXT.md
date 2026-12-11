# Technical handover

The source of truth is `Mustymustapha12/FEDMOGA_LIVE`. Phase 1 audited `main` at `2b3ca6ddbabbb8b6fd4438596fa0dd8a38f7f4b5`. The Phase 9 candidate and its outstanding release gates are documented on `codex/admin-improvements`. Start with [AGENTS.md](../AGENTS.md). Recheck origin, branch and source before changing behavior.

| Read | Use it for |
| --- | --- |
| [Project overview](PROJECT_OVERVIEW.md), [architecture](SYSTEM_ARCHITECTURE.md) | Scope, stack, source entry points and routes. |
| [Schema](DATABASE_SCHEMA.md), [roles](USER_ROLES_AND_PERMISSIONS.md) | Persistence, cascade paths, credentials and backend permissions. |
| [Registration](REGISTRATION_WORKFLOW.md), [payments](PAYMENT_WORKFLOW.md), [membership](MEMBERSHIP_WORKFLOW.md) | Identity, payment verification, transfer approvals, continuation and Lagos dues rules. |
| [Navigation](NAVIGATION_GUIDE.md), [reports](REPORTS_AND_EXPORTS.md), [email](EMAIL_AND_NOTIFICATIONS.md) | Existing screens and jobs, known defects, and approved target behavior. |
| [Environment](ENVIRONMENT_CONFIGURATION.md), [deployment](DEPLOYMENT_GUIDE.md), [backup and recovery](BACKUP_AND_RECOVERY.md), [testing](TESTING_GUIDE.md) | Safe runtime setup, isolation, baseline checks and release gates. |
| [Changelog](CHANGELOG.md) | Source baseline and documentation history. |

## Invariants

A payer's payment ID, provider reference, manual external reference, registration ID and member ID represent different records or identifiers. Keep the payment reference and approval evidence intact. Treat provider responses and transactional state as the source of payment success. Never infer success from a redirect. Keep the single-use continuation workflow for paid but incomplete users.

Registration fees and dues are separate. Dues coverage extends from the day after paid-through for early renewals and otherwise starts on the Lagos date of finalization. Preserve current grace and status rules. Outstanding reporting estimates a next payment. Deactivation must preserve payment, registration, membership and audit records, particularly where parent deletion cascades.

## Ordered continuation

1. Phases 2 and 3 documented the baseline, established disposable MySQL staging and rehearsed backup and recovery with synthetic data.
2. Phase 4 repaired both record Views. Phase 5 added duplicate review and prevention without new constraints. Phase 9 remediation aligned the approved navigation and uses the shared registration ledger for the operational workspaces, filters and pagination.
3. Phase 6 completed the administrator member list and renewal ledger using the existing financial and calendar rules. Phase 7 added audited soft deactivation and Super Admin SMTP configuration. Phase 8 completed registration and membership reports, financial history, full filtered CSVs, and tracked dues reminders.
4. Run full regression and role tests, update docs and push reviewed logical commits to the development branch. Approval is required for any merge or deployment. Domain migration is out of scope.

## Unknowns to resolve

Production schema drift, duplicate counts, bank-transfer intake completeness, deployed job configuration, active backup policy and restore time have not been verified. Use the Phase 8 intake state for awaiting approval. Obtain approval for any change to owing or arrears semantics. Push only to the authorized development branch. Verify the host's deployment branch before any release activity.

## Phase 3 result

The [staging verification record](STAGING_VERIFICATION.md) documents the disposable MySQL instance, successful integration runs, mail sink and backup/restore/rollback rehearsal. See the [registration](REGISTRATION_WORKFLOW.md) and [membership](MEMBERSHIP_WORKFLOW.md) guides for the completed Phase 4 Views and the limitations on unlinked payment history.

## Phase 5 result

Read the [duplicate workflow and synthetic audit](REGISTRATION_WORKFLOW.md) before editing identity, payment initialization, registration completion or manual bank approval. Retain the shared MySQL lock across those write paths. A shared telephone alone is a review signal. Payer, submitted form and member contacts are independent evidence. Never release historical identifiers or reinterpret an audit outcome as permission to alter ownership or financial records.

## Phase 6 result

See the [membership workflow](MEMBERSHIP_WORKFLOW.md) for the current member and renewal screens, filter semantics, confirmed-fee totals, Lagos expiry and existing grace rules. The paginated member and renewal endpoints are read-only. The same membership scope supports the Phase 8 reports and exports.

## Phase 7 result

Read [account permissions](USER_ROLES_AND_PERMISSIONS.md) before changing any account state or session operation. Accounts retain their existing identities and financial links after soft deactivation. For mail configuration and recovery, use the [email guide](EMAIL_AND_NOTIFICATIONS.md) and [environment guide](ENVIRONMENT_CONFIGURATION.md). The deployment allowlist and independent SMTP key must be set before configuring a saved endpoint.

## Phase 8 result

See [reports and exports](REPORTS_AND_EXPORTS.md) for the authoritative row definitions and reuse the same SQL scope for report totals, pages, downloads, and reminder selections. See [email and notifications](EMAIL_AND_NOTIFICATIONS.md) for explicit preview, eligibility, same-day deduplication, and retry outcome handling. [The data plan](PHASE_8_DATA_PLAN.md) describes the additive tables and downgrade considerations. Production rollout remains separately authorized.

Phase 9 documents the [QA results and outstanding release gates](PHASE_9_RELEASE_READINESS.md) and the [operator checklist](PRODUCTION_RELEASE_CHECKLIST.md).

Keep the navigation, reports, operational row counts and CSVs aligned. Intake rejection is an audit event with the submission ID as its target. The serialized approval path must continue checking this decision. The operator evidence in the production checklist is a separate release gate.
