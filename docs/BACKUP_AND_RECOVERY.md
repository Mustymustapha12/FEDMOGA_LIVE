# Backup and recovery

This runbook describes preparation and rehearsal. No production database access, backup, restore, or member-data copy was performed for the documentation phase.

## Rehearse on synthetic staging

1. Verify the database server, schema, owner and account grants. Record the app revision, engine version, snapshot timestamp and restore destination. Keep the destination separate and empty.
2. Capture a provider snapshot or a logical dump using the engine-compatible client. For the checked-in InnoDB tables, a transaction-consistent logical dump can be used while preventing concurrent schema changes. Check the command exit status and capture a checksum. Restrict file permissions and keep backups encrypted and outside Git.
3. Restore into a second disposable schema with its own credentials. Confirm that the dump does not switch schemas or create a database before importing. Restore the matching encryption key through the secret manager only if required for an authorized restore. Never open restored historical mail for delivery. Keep schedulers and outbound integrations disabled.
4. Compare schema, row counts and sums of successful registration and dues payments grouped by mode and source. Verify unique references, bank approval evidence, registration-to-payment and member-to-registration links, coverage and paid-through dates, and email and audit records. Exercise recovery and report paths with synthetic data.
5. Log duration, validation results and the rollback steps. Remove rehearsal copies according to the authorized retention policy.

Example for a disposable TCP instance, using synthetic-only schemas and interactive client authentication. Replace the account and port with verified staging values. The restore target must already exist.

```sh
umask 077
mysqldump --host=127.0.0.1 --port=3307 --user=staging_backup --password \
  --single-transaction --no-tablespaces fedmoga_test > fedmoga_test.sql
# Verify the previous command succeeded and inspect the dump before importing.
shasum -a 256 fedmoga_test.sql
mysql --host=127.0.0.1 --port=3307 --user=staging_restore --password \
  fedmoga_restore_test < fedmoga_test.sql
```

[MySQL mysqldump reference](https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html)

## Production approval and rollback

Before any approved database change, require a named operator, agreed recovery point and retention, an encrypted recent backup, a verified isolated restore and a previous deployable app revision. Require approval before creating or restoring production backups. Use approved sanitized data if synthetic rehearsals do not answer a migration question.

Prefer application rollback when schema compatibility permits. A database restore after transactions have arrived requires an approved write strategy and reconciliation of intervening payments, registration completions, renewals, references and queued mail. Never overwrite an active ledger with an older snapshot without that reconciliation and explicit approval. Avoid destructive schema changes and cascade-based account removal.

## SMTP and account recovery

A database snapshot includes encrypted SMTP configuration and account deactivation state. Record which secret-manager key versions correspond to each backup. Store independent key backups with restricted access outside the database backup location. In an isolated restore, use the key that encrypted the saved SMTP row, and use an approved mail sink before enabling any outbound jobs.

If a key is lost, the encrypted SMTP credentials are unrecoverable without the matching recovery key or an earlier recoverable snapshot. An authorized operator must restore matching configuration and key material together or explicitly reset the saved SMTP configuration and enter new credentials. Keep live mail disabled during restoration and repeat connection and delivery verification before returning to service. Do not restore an older full database to reactivate an account or recover a single SMTP setting. Use the account reactivation workflow or an authorized targeted configuration recovery so later payments and audit events remain intact.
