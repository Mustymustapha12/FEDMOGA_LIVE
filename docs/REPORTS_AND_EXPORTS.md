# Reports and exports

Admin and Super Admin can open Registration Reports, Membership Reports, and the combined Payment History. Choose a payment mode to keep test and live figures separate. The APIs enforce administrator authentication, and report and export responses are non-cacheable.

## Registration figures

A registration report row represents one stored registration checkout or payment, or one bank submission awaiting approval or rejected. Completed means that the payment has a linked submitted registration. Incomplete includes paid-but-incomplete records, pending or unsuccessful attempts, and unapproved submissions. The total is a workflow record count. Multiple attempts by one person can contribute multiple rows.

Only authoritative payment rows with `SUCCESS` count as paid. Unique stored transaction references and the one-to-one registration/payment relationship prevent repeated callbacks from multiplying the total. The manual classification comes from bank intake or stored manual approval. Historical manual approvals can include already verified external payments entered by administrators. A recorded bank submission shows the reported amount and date, and has no verified payment date. The approved bank row takes its place in matching history after approval.

Registration date bounds use submission date for completed forms and the recorded/start date for records without a form. Payment date bounds use the ledger's paid timestamp and omit undated records. Date bounds are inclusive on the stored date strings. Identity and reference searches are literal partial matches with SQL wildcard escaping. Filters combine with AND.

## Membership and financial figures

Membership reports reuse the member-list status, grace, renewal plan, and outstanding estimate. Active and paid/up-to-date refer to the same coverage rule. Owing means the existing positive estimate of one renewal at current prices for an enabled member outside active coverage. It is not a lifetime debt ledger. Expiring refers to active members paid through a date from today in Lagos through 30 days from today.

The dues aggregation joins actual dues rows in the chosen mode. Confirmed dues totals include only successful recorded dues fees. Pending dues are counted separately. Confirmation with recorded coverage yields a renewal count. The last confirmed payment comes from the most recent dated success. When payment dates are selected, the membership report includes members with a matching recorded payment date and the dues aggregates are scoped to those dates. The outstanding estimate remains based on current membership state. Individual renewal rows and coverage dates are available in Payment History and its CSV.

Payment History keeps registration and membership dues amounts separate, shows the recorded external reference and approval metadata, and permits lookup by the reference. Failed means a stored `FAILED` row. Awaiting bank approval is supported for recorded registration transfers. The current dues workflow creates a manual ledger row upon confirmation. The existing Paystack verification flow does not always persist provider rejection or abandonment as a final state. Such attempts remain pending in the source ledger. No status or fee is inferred from a browser return or an unapproved bank transfer.

## CSV

Reports and export queries share the same filtered SQL rows. The page size controls display only. Export reads 250 rows at a time with a stable date/key cursor under a read-only consistent snapshot. It streams UTF-8 with a BOM as an attachment. Each field is quoted and escaped, and formula-like or leading control values are prefixed with a single quote. Date, member and payment IDs, external references, approval fields and optional renewal coverage are included in their appropriate exports.

The older Paid Registrations list and admin bootstrap retain their existing data paths. The reports and downloads do not depend on the bootstrap's 500-payment slice.

All Registrations defaults to all payment modes and supports independent method, payment status and form-completion filters, contact search and date ranges. Pending & Incomplete defaults to all unfinished records and supports a paid-only completion filter. Table totals and full CSV downloads use the same predicates, independent of page size. Previous Payments to Approve uses a selected mode and manual method, with separate paid, awaiting and rejected status views. Rejected submissions retain rejection actor and date and are excluded from successful totals. Payment mode is included on rows and in the CSV.

## Serial numbers and sort order

The administrative registration, bank transfer, membership, renewal and payment record lists show S/N. The default is **Ascending** (oldest first). Select **Descending** to show the newest records first. The same timestamp and record ID break ties in both directions. Ascending displays 1 through the filtered total. Descending displays the filtered total through 1. Numbers continue across pages and are recalculated when filters change. Existing registration numbers, payment references, member IDs and dues history retain their stored values.

The server-generated CSV follows the selected order across all matching rows. The S/N column is appended so existing CSV fields keep their positions. The submitted-form export retains its existing serial column and ordering behavior.

All Registrations defaults to **Combined records** for operational review. A combined row shows the primary record's payment and registration status alongside the reviewed name and contact details. Select **Original records** to include every underlying registration and checkout. Financial reports and payment totals continue to count original ledger rows. The export follows the selected record view.

Ordinary report counts, payment history and CSV exports exclude archived records. Archiving a registration or member also hides the directly linked registration payment and the member’s dues entries. Archiving an individual payment or dues entry leaves its underlying ledger record intact. Membership expiry and renewal rules still use the existing stored entitlement; archive is a reporting and visibility action and does not reverse or refund a payment. The Recycle Bin provides a separate CSV for each archived entry.
