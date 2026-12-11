# Phase 8 data change and recovery plan

Two additive tables support bank-transfer intake and administrative reminder tracking. Existing payment, registration, member, dues and queue definitions remain in place. There is no backfill, contact normalization change, or destructive migration. Initialization uses the repository's existing `CREATE TABLE IF NOT EXISTS` path.

Before any approved release, verify an encrypted backup and isolated restore as described in [backup and recovery](BACKUP_AND_RECOVERY.md). Exercise fresh initialization and restore with synthetic rows, and confirm pending intake never enters paid totals. Application rollback uses the prior build and leaves the new tables intact. Preserve intake and tracking for reconciliation before clearing any data. Disable scheduling during an approved downgrade until queued reminders are reviewed, since the prior worker does not implement their eligibility and retry safeguards.

The staging rehearsal backed up a prior synthetic schema and restored its 14 tables into a fresh isolated instance. The Phase 8 app initialized the two additional tables on that schema. Integration tests verified unchanged ledger counts during intake and exact export reconciliation. The snapshot and test data were kept outside Git.
