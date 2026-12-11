# Instructions for FEDMOGA_LIVE

## Repository and release

- Work only in `Mustymustapha12/FEDMOGA_LIVE`, with canonical Git remote `https://github.com/Mustymustapha12/FEDMOGA_LIVE.git`. Verify origin, the current default branch and the source revision before changing files. Use the current repository as the source of truth. Historical repositories and handovers do not establish current behavior.
- Fetch the current default branch and create a dedicated development branch for new work. Continue an assigned development branch when directed. Keep the production/default branch protected. Never develop, push directly, merge, deploy, change domain or hosting settings, or alter production callback/webhook settings without the applicable explicit approval.
- Read the [technical handover](docs/AI_DEVELOPMENT_CONTEXT.md) and relevant documentation first. Inspect real source, routes, authorization and tests before editing. Preserve existing design, branding, accessibility, responsive behavior and supported workflows.
- Review diffs for secrets and personal data. Run relevant checks and update affected documentation. Report actual pass, fail and skip results. Commit tested units with descriptive messages and push only to the development branch in the same repository once authenticated. Report the hash, changed files and push result.

## Data, payments and security

- Use isolated staging with synthetic data, staging secrets, test Paystack and a mail sink. Keep schedulers disabled until destination, credentials and outbound mail isolation are verified. Never experiment against production or copy member data, initiate a real payment, or send real mail during development.
- Protect credentials, session and continuation tokens, payment records and personal information. Keep secrets outside Git and browser responses, and redact logs and reports. Enforce role and ownership checks on the server, including for direct API calls.
- Preserve registration, membership, payment, dues and audit history. Use deactivation for account removal where appropriate and enforce hierarchy, self-removal and last-active-Super-Admin protections for the requested workflow. Review cascade paths before deleting anything. Never run unapproved destructive migrations, historical duplicate cleanup or production backups/restores.
- Preserve references, manual approval evidence, server-side payment verification and single-use continuation credentials. Maintain transactional integrity for retries and concurrent writes. Keep registration fees separate from dues. Get approval before changing financial calculations, payment rules, Lagos calendar boundaries, grace periods or renewal behavior.
- Before database changes, document the migration, backup, restore verification and rollback strategy. Rehearse on disposable staging. Respect the current phase and stop before the next phase when review is required.
