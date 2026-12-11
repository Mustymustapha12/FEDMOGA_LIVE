# Testing guide

Use the repository's locked dependencies and Node.js >=22.13.

```sh
npm ci
npm test
npm run typecheck
npm run build
git diff --check
```

The test command uses Node's runner with tsx and serial test files. The project has a formatter script, no separate lint script and no standalone migration suite. The Phase 1 baseline completed with 16 tests passed, 5 skipped, and typecheck and build passed.

## Opt-in integration coverage

- `FEDMOGA_RUN_DB_TESTS=true` enables the direct MySQL suite. It requires a disposable schema ending in `_test`. It writes settings and payment records and mocks provider and mail calls in-process.
- `FEDMOGA_APP_TEST_URL` enables HTTP suites. Start a separate app on the same disposable test database and provide matching database configuration, APP_URL and synthetic bootstrap credentials to the test process. Use production-mode cookies over staging HTTPS for the Secure cookie test. Node's test process does not load Next.js environment files automatically.
- Run the HTTP and direct MySQL suites separately against independently reset disposable environments when diagnosing failures. The direct suite mutates checkout settings. The HTTP suites include destructive test-data cleanup and must never target a database containing real records. Omit both opt-ins for a database-free run.

Before feature work, capture integration results for authentication, direct authorization, Paystack verification and webhook, manual approvals, activation, dues and cleanup. Subsequent QA must also cover navigation and responsive UI, exact IDs for Views, simultaneous duplicate attempts, all-page exports, account removal protections, SMTP restrictions and reminders in a mail sink. Rehearse any future schema changes on staging and retain migration and rollback results. None of the skipped suites or browser scenarios can be counted as passing from the baseline.

The [Phase 3 staging record](STAGING_VERIFICATION.md) records successful runs of all five opt-in suites on synthetic MySQL and the isolated restore comparison.

## Phase 4 record Views

With the HTTP opt-in enabled, `tests/views.test.ts` exercises Admin and Super Admin access, visitor and member denial even for a member's own ID, wrong ID types, malformed IDs, sanitized non-cacheable responses and the synthetic registration and dues histories. It also checks that a manual CSV preview does not create a payment. Use a fresh disposable schema for the complete integration run, since existing suites create and clean up synthetic records.

## Phase 5 duplicate registration

`tests/registration-duplicates.test.ts` covers normalization without database access. Its HTTP opt-in suite uses the isolated database for historical conflicts, a disabled member with different contact details, shared telephone numbers, name-only lookalikes, parallel checkout and completion requests, and original paid continuation. The test mocks provider initialization and counts calls. It verifies both administrator roles can detect and review matches, member and visitor requests are denied, and an awaiting-approval bank preview does not create a payment. Run on an empty disposable schema with the existing integration suites.

## Phase 6 membership management

`tests/membership-management.test.ts` covers Lagos midnight and calendar boundaries, then uses the HTTP opt-in with synthetic members to test combined server filters, literal search, counts, pagination, empty histories, and role restrictions. It verifies no accrual from pending or unapproved payments, mocked Paystack confirmation and retry, traceable approved bank transfers, early/expired renewals, and parity with the existing grace-aware status function. As with the other HTTP suites, use a newly initialized disposable `fedmoga_test` database.

## Phase 7 account and SMTP checks

`tests/admin-accounts.test.ts` exercises role boundaries, the last-Super-Admin rule on the fresh test installation, exact email confirmation, session and token revocation, and history preservation. It uses actual admin and member sessions against the isolated app. Run it with a fresh disposable database alongside the existing suites.

`tests/smtp-admin.test.ts` also requires the loopback STARTTLS sink on port 3465, `FEDMOGA_SMTP_TEST_CAPTURE_PATH` and `FEDMOGA_SMTP_TEST_PASSWORD`. The sink accepts test-only authentication, records synthetic recipient and subject markers, rejects a connection test when a file named after the capture path with a `.reject` suffix is present, and discards messages locally. Configure the matching server-side test allowlist and trust the sink certificate in the test process. The suite verifies stored ciphertext, credential omission, previous-key decryption, safe failed saves and tests, and delivery via the existing queue. These test fixtures must stay outside production.

## Phase 8 reports and reminders

`tests/phase8-reporting.test.ts` checks shared report predicates, counts, status and date filters, 509 registration records across more than one streaming batch, membership export counts, CSV quoting and formula protection, role denial, and bank intake transitioning into the existing ledger. It also checks individual and bulk previews, actor-bound confirmation, concurrent deduplication, the eligibility recheck, safe failure history and transient retry without a second accepted email. The full opt-in requires the same disposable HTTP application and authenticated loopback mail sink as Phase 7. In addition to the Phase 7 test reject trigger, the sink uses capture-path suffixes `.defer` and `.reject-recipient` to simulate a one-time 450 and 550 for the synthetic address in the corresponding file.

## Phase 9 release verification

Use a newly initialized disposable database for each full integration run. Persistent synthetic users, mail settings, continuation credentials and rate counters affect repeat runs. See the [release-readiness report](PHASE_9_RELEASE_READINESS.md) for the full test, schema, benchmark and responsive results.

## Phase 9 remediation

The HTTP auth and V2 suites expire issued session rows in the disposable database and verify that the same credentials receive HTTP 401. Account deactivation tests separately verify revocation. Reporting tests exercise all-mode filters, paid-but-incomplete listing, approval by existing submission ID, and rejection concurrency and replay protection. The browser rehearsal intercepts Paystack API calls server-side and the hosted checkout URL in Chrome. Use only a loopback app, synthetic inputs, test-mode provider configuration and the isolated TLS mail sink.
