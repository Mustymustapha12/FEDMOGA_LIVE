# Deployment and isolated staging

The repository defines `npm ci`, `npm run build` and `npm start` as the install, build and production start sequence. Use Node.js >=22.13. The app provides `/api/health` for runtime diagnostics. Successful builds do not validate database access, SMTP, Paystack or scheduler routing.

## Staging options

| Option | Setup | Tradeoff |
| --- | --- | --- |
| Local MySQL | Use a supported macOS MySQL package or an approved Homebrew installation. Run a dedicated instance with its own data directory and loopback port. Use a disposable `fedmoga_test` schema and synthetic records. | Recommended for first integration runs. It needs local installation or service access. No externally reachable webhook endpoint is required for the mocked verification suite. |
| Dedicated staging service | Provision a separate MySQL instance and a staging-only user. Restrict access to the staging app and authorized testers. Require verified TLS where supported and run the app on a separate HTTPS origin. | Appropriate for shared QA and provider test callbacks. Needs a staging owner, provisioned instance, network access, TLS trust and separate Paystack test credentials and SMTP sandbox. |

This Intel macOS workspace had Homebrew available, with no MySQL/MariaDB package or executable found during preparation. Docker was not running. MySQL's native package installation can require administrator privileges. A standalone distribution with a separate user-writable data directory is also an option where available. [MySQL installation on macOS](https://dev.mysql.com/doc/refman/8.4/en/macos-installation.html)

## Setup and verification order

1. Provision an empty test instance or dedicated loopback service. Create a schema ending in `_test` and an app account restricted to it. The current bootstrapping path needs schema-local CREATE and REFERENCES privileges and normal application CRUD. Avoid root credentials in the app.
2. Set a separate origin, credentials and encryption key. Explicitly set `ALLOW_LIVE_PAYMENTS=false`, use only test-mode provider credentials if needed, and use synthetic records. Disable scheduled invocations and keep the staging job secret unset. Use no mail transport or an authenticated TLS mail sink.
3. Confirm the hostname, port, schema and grants with the staging owner before applying credentials. Confirm that backup and restore destinations are isolated. Inspect the app health response and exercise bootstrap only after verifying isolation.
4. Run the database and HTTP checks using the same disposable database. Use a TLS-capable HTTPS origin or loopback HTTPS reverse proxy to cover production-mode cookies. For provider test callbacks, configure only a separate authorized test endpoint.
5. Enable a staging scheduler only after proving the target URL and job secret are staging-only and the mail sink cannot deliver to real recipients. Leave the existing production schedule untouched.

Before any later release, confirm which branch the host deploys, smoke-test the reviewed revision on staging and follow the [recovery runbook](BACKUP_AND_RECOVERY.md). Production rollout, merge and domain changes require explicit approval. Follow the [production release checklist](PRODUCTION_RELEASE_CHECKLIST.md) after resolving the [Phase 9 QA findings](PHASE_9_RELEASE_READINESS.md).
