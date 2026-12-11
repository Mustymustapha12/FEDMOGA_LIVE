# Phase 3 staging verification

Run on 2026-12-11 against the application implementation documented in Phase 2 at `a7108f8133952897a4e1f4804f1f5a577f7cc30b`. This was a local synthetic rehearsal.

## Isolation and setup

- MySQL Community Server 8.4.11 used the official Intel macOS tar archive, a private temporary data directory and socket, and TCP listener `127.0.0.1:3307`. Checksum verification preceded extraction. No system-wide service was installed. Initialization failed inside the command sandbox and succeeded in a fresh private directory with the approved execution context.
- The app used `fedmoga_test` and a schema-scoped account. Attempting to select `fedmoga_restore_test` as the app account was denied. The first health check created all 14 tables using the existing schema, and first login bootstrapped a synthetic Super Admin.
- The app ran in production mode locally through a trusted loopback HTTPS proxy at `https://127.0.0.1:3443`, with separate synthetic credentials and an independently generated key. The app, proxy, SMTP sink and database listened only on loopback. The app started with a clean process environment. MySQL event scheduling was off, the app's job secret was unset, and its scheduled endpoint returned HTTP 401.
- The app selected Paystack test mode with live payments disabled. Integration tests mocked Paystack. Synthetic records labelled live exercised cleanup protection and never represented live transactions. Temporary mock checkout settings were removed after the direct MySQL suite. An external Paystack test checkout was outside this rehearsal and requires separate test credentials.
- The HTTP suite that expects missing SMTP ran with mail settings absent. A separate TLS smoke test used a capture-only mail sink on `127.0.0.1:3465`. One message was accepted and discarded with no relay. The temporary app, proxy and sink were stopped after the rehearsal. MySQL remained running locally.

## Integration results

| Suite previously skipped | Result |
| --- | --- |
| HTTP/MySQL test cleanup and audit | Passed |
| HTTP/MySQL manual payments, duplicate references, CSV, continuation and cleanup | Passed |
| V2 migration, activation, member isolation, renewals, receipts, reminders and session revocation | Passed |
| HTTP authentication, origin validation, Super Admin writes and session revocation | Passed |
| Direct MySQL Paystack verification, webhook authentication, recovery and atomic registration | Passed |

The focused HTTP run also passed the standalone manual CSV case. Combined result across these two invocations was six passed, zero failed, zero skipped.

## Backup, restore and rollback

The verified source schema was backed up with a transaction-consistent logical dump. The dump checksum matched, and the file contained no schema-switching, database-creation or drop commands. It was imported into a separate empty `fedmoga_restore_test` schema. The comparison report was identical before restore, after restore and after rollback.

| Table | Source | Restored | After rollback |
| --- | ---: | ---: | ---: |
| admins | 4 | 4 | 4 |
| audit_logs | 26 | 26 | 26 |
| checkout_links | 1 | 1 | 1 |
| dues_payments | 3 | 3 | 3 |
| email_jobs | 12 | 12 | 12 |
| manual_payments | 2 | 2 | 2 |
| member_sessions | 0 | 0 | 0 |
| member_tokens | 7 | 7 | 7 |
| members | 5 | 5 | 5 |
| payments | 9 | 9 | 9 |
| rate_limits | 15 | 15 | 15 |
| registrations | 6 | 6 | 6 |
| sessions | 10 | 10 | 10 |
| settings | 7 | 7 | 7 |

Payment totals by mode and source, dues fees and charged totals, approval evidence and audit action counts matched. No orphaned registration-payment, registration-member, member-dues, or payment-approval links were found. References remained unique. The database rejected a duplicate payment reference and deletion of a payment referenced by a registration.

A synthetic registration deletion on the restored copy cascaded to its member, dues, email jobs and member tokens. The payment remained. Transaction rollback recovered the original rows and counts. Three successful dues rows retained their period dates. The V2 suite deliberately rewound the member's paid-through date to exercise reminders, so that test fixture ends with a paid-through value earlier than its recorded periods.

Completed payments retained no continuation credentials. A separately approved incomplete manual payment retained its approval and token hash, ciphertext and expiry after restore. Decrypting the source credential with the staging key reproduced the stored hash without printing either value.

The dump and staging secrets were kept outside Git in a private temporary directory. No production service, data, backup or configuration was used. Follow [backup and recovery](BACKUP_AND_RECOVERY.md) for future rehearsals.
