# Changelog

## Phase 8 reports and reminders

- Added registration and membership reports, combined payment history and full filtered streaming CSV exports.
- Recorded awaiting bank-transfer submissions separately from paid transactions. Added previewed and confirmed dues reminders with eligibility recheck, deduplication and SMTP outcome tracking.
- Added two tables through existing schema initialization. Existing payment verification and balance rules were preserved.

## Phase 7 account lifecycle and SMTP

- Added role-checked account deactivation with email confirmation, authentication revocation and preserved registration and financial history.
- Added Super Admin SMTP settings with independent encryption, endpoint allowlisting, connection tests, test delivery and audit events. Existing notifications use the saved transporter or the server environment fallback. No schema migration.

## Phase 6 membership management

- Added paginated member and renewal queries with combined filters, expiry monitoring and confirmed dues totals.
- Expanded the member profile and retained the existing dues settings and approval tools. No schema or financial calculation changes.

## Phase 5 duplicate registration review

- Added normalized contact and personal-detail review in Registrations, with audited outcomes and links to both record Views.
- Serialized checkout reservations and registration completion to prevent duplicate payment initialization and submissions while preserving original continuation. No schema or historical record changes.

## Phase 4 record Views

- Added Admin and Super Admin registration and member detail dialogs with direct ID lookups, verified references, linked histories and existing role-specific actions.
- Added a read-only detail View for manual approval previews. Schema and financial rules are unchanged.

## Phase 3 staging verification

- Recorded isolated MySQL initialization, five passing integration suites, capture-only SMTP and the synthetic backup and rollback rehearsal in [staging verification](STAGING_VERIFICATION.md).

## Phase 2 documentation

- Added the source-backed technical handover, operating guides and permanent repository development rules.
- Recorded verified workflow behavior, pending requirements, staging alternatives and backup and rollback procedures.
- This documentation revision changes no application code, schema or financial calculations.

## Audited source baseline

- `2b3ca6d` — Unify sign-in, group dashboard menus and fix all member export numbering.
- `e211d81` — Brand all emails, lock payment identity and add sidebar dashboards and filtered reports.
- `022b25a` — Add FEDMOGA V2 member accounts, calendar dues and renewal administration.
- `6dade67` — Initialize FEDMOGA V2 repository.

## Phase 9 release QA

Updated Next.js to 16.5.1 and Nodemailer to 10.1.4 in response to package advisories. Recorded regression, migration, backup and responsive checks in the [release-readiness report](PHASE_9_RELEASE_READINESS.md). The [production checklist](PRODUCTION_RELEASE_CHECKLIST.md) is pending operational approval and release gates.

## Phase 9 remediation

Aligned the administrative sidebar, added the filtered All Registrations and Pending & Incomplete workspaces, and integrated bank-transfer review and audit-backed rejection. Preserved Payment History, duplicate review, manual approval and submitted-form export. Added release verification for expired sessions and the public checkout and continuation workflow.

## Duplicate review and consolidation

Added a separate Review Duplicates submenu and a confirmed Same person workflow with primary-record selection and editable combined details. The combined view preserves links to all original payment and membership histories. Different people remains an audit-only decision. Review and consolidation events record their actor and timestamp. The database upgrade adds only the consolidation metadata table.
