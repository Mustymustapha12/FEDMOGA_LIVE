# Environment configuration

Use private runtime environment variables or a gitignored local environment file. Copy variable names from `.env.example` and supply isolated values. Treat its example host, address and socket values as placeholders.

| Variables | Purpose |
| --- | --- |
| `APP_URL` | Canonical origin for browser writes, callbacks and mail links. Use a matching loopback HTTP origin in dev mode or a separate HTTPS origin in production mode. |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | MySQL TCP connection, default port 3306. Use a schema-scoped account. |
| `DB_SOCKET`, `DB_SSL` | Optional Unix socket instead of TCP. Setting DB_SSL to true verifies remote TLS certificates. |
| `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` | Bootstrap initial Super Admin on an empty admins table. Use a synthetic identity in staging. |
| `FEDMOGA_ENCRYPTION_KEY` | 32-byte hex key for AES-256-GCM. Needed by the encrypted Paystack secret, continuation and mail payload paths. Generate independently for staging and retain the original key for authorized recovery of existing ciphertext. |
| `ALLOW_LIVE_PAYMENTS` | Must remain false in staging. Test/live credentials and active mode are managed through the admin settings. Use only test values. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Use a TLS-capable mail sink with authentication, or leave SMTP absent for runs that do not send mail. |
| `JOB_SECRET` | Bearer secret for scheduled work. Leave unset while staging isolation is under verification. |
| `FEDMOGA_RUN_DB_TESTS`, `FEDMOGA_APP_TEST_URL` | Test-runner opt-ins. See the [testing guide](TESTING_GUIDE.md). |

Keep encryption-key copies in an authorized secret manager with separately controlled access. Changing the key makes existing ciphertext unreadable unless handled by a planned key migration. Application settings, provider credentials and backups must never be copied to a staging environment containing synthetic data.
