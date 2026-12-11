# Registration workflow

1. Public checkout collects payer name, email and phone. Paystack initialization stores a pending payment under a generated reference. Previous payments can instead enter through a verified manual approval.
2. Payment confirmation creates a private continuation credential. A successful payment can remain incomplete until a form is submitted. Recovery and continuation belong to the original payment.
3. `/api/register` locks the payment record, checks success and the credential hash and expiry, validates configured form answers against the payment identity, inserts the registration, marks the payment completed and attempts member creation in the transaction. An existing member with the same email and mode prevents a second member row while allowing the registration to complete. The database allows one registration per payment.
4. The registration form, validation and admin publishing are backed by `server/form.ts`, `app/form-config.ts` and the settings API.

All Registrations, Pending & Incomplete and Payment History open submitted records by registration ID and unfinished checkout entries by payment ID. `GET /api/admin/registrations/detail` takes exactly one of `registrationId` or `paymentId` and requires Admin or Super Admin. The dialog shows payer identity, submitted answers when available, completion, settled date, payment method and status, and the actual stored Paystack or external manual reference. It also shows manual approver and approval date when present. Existing continuation and reminder actions remain available for eligible records.

The linked payment comes from the registration's foreign key. Other attempts are shown separately when the recorded name, email, phone and payment mode match and the attempt is unlinked to a registration. The schema has no shared attempt identifier. Attempts with changed identity details cannot be linked reliably, and a matching attempt is not evidence of ownership or payment. Manual CSV preview has its own View for entries awaiting approval. These entries remain unsaved until approval, with no database record to open directly.

Planned listing work includes independent payment-status, method and completion filters, name/email/phone search, date range and configurable pagination defaulting to 25.

## Duplicate prevention for new submissions

- Email comparisons trim surrounding whitespace and ignore case. Aliases, plus tags and dots are preserved. Membership sign-in uses one email per payment mode, so people sharing an email need separate account emails.
- Telephone comparison removes whitespace, parentheses, dots and hyphens. Nigerian mobile numbers such as `080…`, `+234 80…`, `00234 80…` and `234 (0) 80…` compare in canonical `+234` form. Other numbers keep their country prefix if supplied. The recorded display format is retained. The checkout form and API use the same validation.
- Checkout compares the submitted identity with registration payment contacts, submitted form snapshots, and member contacts in the same mode, including disabled members. A normalized email match or a normalized phone together with the same full name can block a new checkout. A shared phone with a different name and independent email, or a similar name alone, does not block it.
- The checkout reservation and the registration submission independently check for conflicts. A MySQL named lock serializes the check and write across application processes on the same database. The pending reservation commits before the provider call. A repeat request doesn't receive the existing reference, checkout URL or continuation credential. No identity index or unique constraint was added.
- A paid but incomplete person uses the original reference and payment email in Verify and continue, or the existing private continuation link. Registering still requires the original successful, unexpired, single-use payment credential. If there are already multiple verified receipts in historical data, the first valid completion to commit wins; other receipts retain their stored status and need staff review. Manual approval records an externally verified receipt even when another potential match exists. It does not bypass the completion guard.
- A pending payment also stops a second initialization. When provider initialization is rejected or its result is uncertain, FEDMOGA must reconcile the original reservation before another attempt is made. The system does not assume an old pending row is safe to ignore. Unsaved bank-transfer previews cannot act as reservations.

## Administrative review

Open **Paid Registrations → Review possible duplicates**. Admin and Super Admin can choose test or live mode and compare the earliest completed registration for each match, or the earliest payment attempt when none is complete. The review pairs normalize and compare payer, form and member contacts separately. An exact contact match establishes matching data. The person's identity remains subject to review. Possible personal matches use an exact normalized full name with a matching birth date or graduation year, and display the reason without revealing the matching birth date in the review list. Names alone do not determine duplicates.

Reviewers can open both records in the Phase 4 View and record Same person, Different people or Cannot reliably link. Outcomes append an audit entry and have no effect on ownership, references, payments, duplicate guards or account access. The scan links pairs by saved evidence. Different contacts and changed names without corroborating fields can leave records unlinked.

### Read-only audit before implementation

The audit ran against the Phase 4 synthetic `fedmoga_test` schema, with 17 payments, 10 registrations, 8 members, and 6 administrator accounts. Across all payment records, two normalized email groups involved seven rows and three normalized phone groups involved fifteen rows. Among completed registrations, two normalized email groups involved four rows and three normalized phone groups involved ten rows. Counts were scoped by test/live mode. Member and payer email and phone agreed for the eight linked fixture members in that snapshot. There were no disabled members in the snapshot. New isolated fixtures verified both contact drift and disabled members. No historical rows were changed during the audit.

## Previous payments to approve

View awaiting transfers by mode. The administrator must verify the reference and amount against the bank before accepting or rejecting a submission. The decision uses the stored submission and the same serialized write path as manual approval. Approval records the payment and opens the existing private registration workflow. Rejection records an audit event against the original submission, blocks later approval in that mode, and creates no payment or continuation credential. Both outcomes remain reviewable. Test and live approval and bulk-import permissions retain the existing checks.
