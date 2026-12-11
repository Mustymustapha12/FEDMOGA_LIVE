# Reports and exports

`app/report-data.ts` filters and formats registration/member rows for `app/member-report.tsx`, including available identity and date criteria. `app/membership-admin.tsx` shows member/dues figures and can export dues payment rows. Existing CSV code escapes quotes and prefixes spreadsheet formula-like cells. The member report uses registration-number ordering and its own ascending or descending serial numbering.

The registration payment state in `/api/admin/state` limits results to the latest 500 by creation date. Registration rows use a separate joined query. Member state and dues payment reporting use the selected payment mode. Dues collections sum successful recorded dues fees; coverage and paid-through drive the existing outstanding estimate.

Planned registration totals include payment method, status, completeness and date range. Planned membership totals include up-to-date, owing, overdue, expiry, periods and outstanding balances. Payment history should include the authoritative reference and linked record, source, state, amount and payment date. Build exports from the same server-side filters across all pages, while applying role and scope checks and preserving financial and test/live distinctions. Verify with more than 500 records, repeated callbacks and manual references.
