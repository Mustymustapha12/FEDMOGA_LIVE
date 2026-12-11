# Payment workflow

Registration payment status is `PENDING` or `SUCCESS` in the checkout and completion paths. The separate `completed` flag describes form submission. The manual approval join identifies manually recorded payments. There is no persisted awaiting-bank-approval status in this schema. Map the planned filter after confirming the workflow for submitted but unapproved transfers.

Paystack callback and webhook paths rely on server verification. Verification checks the stored reference, currency, mode, payer email and amount. Short payments are rejected. Payment validation accepts eligible customer-borne charges above the expected amount. The webhook validates the provider signature against the configured mode key. The browser redirect alone provides no proof of payment.

Registration verification conditionally updates eligible, incomplete rows. The continuation credential is stored as a hash for validation and encrypted for recovery, with 30-day expiry. Registration consumes it under a row lock. Preserve recovery of the original payment and avoid new successful-payment counting for retried callbacks.

Administrators confirm historical payment against external records before creating a successful manual registration payment. The transaction records the external reference, approval identity and time. Super Admin-only CSV preview and bulk approval complement single approval. Preserve both the internal and external references and their linkage. Pending checkout attempts and unapproved transfers should not enter successful-payment totals.

Dues use a separate payment table and finalizer. Keep provider fees distinct from dues amounts when reporting, and retain the reference, source, status, dates and covered period. See [membership rules](MEMBERSHIP_WORKFLOW.md).
