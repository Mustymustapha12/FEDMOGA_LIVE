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

## Saved SMTP settings

| Variable | Purpose |
| --- | --- |
| `FEDMOGA_SMTP_ENCRYPTION_KEY` | Independent, randomly generated 32-byte hex key for saved SMTP configuration. It must differ from `FEDMOGA_ENCRYPTION_KEY`. |
| `FEDMOGA_SMTP_PREVIOUS_ENCRYPTION_KEY` | Temporary previous key for rotation. The server tries it for decryption only. |
| `FEDMOGA_SMTP_ALLOWED_ENDPOINTS` | Comma-separated deployment-approved DNS hostname or IPv4 and port pairs, for example `mail.example.invalid:587`. Enforcement applies when saving or using a saved configuration. The operator controls these endpoints and must trust their DNS. |

Generate the key in a trusted administrative session with a cryptographic random generator. Store it in the deployment secret manager and store its encrypted recovery copy separately from database backups. Leave saved SMTP unconfigured when using the legacy environment fallback. A saved configuration that cannot be decrypted or whose endpoint loses allowlist authorization fails closed.

For rotation, retain a recovery copy of the active key. Configure the new active key and set the former key as the previous key on every application instance. After deploying those environment values through the authorized operations process, verify and save the existing SMTP settings with the saved credential inputs blank. The server encrypts the replacement with the new key. Verify delivery before removing the previous key from all runtime instances. Keep that old key in restricted recovery storage for backups that still reference it.

With mysql2 3.26.5, a server using `caching_sha2_password` can reject initial authentication over TCP without TLS. For that authentication mode, use verified TLS with `DB_SSL=true` or a host-provided Unix socket with `DB_SOCKET`. Verify the production connection method and account grants before releasing.
