# Navigation guide

| Section | Entries |
| --- | --- |
| Dashboard | Dashboard |
| Registrations | All Registrations, Review Duplicates, Pending & Incomplete, Previous Payments to Approve, Reports & Export, Registration Form |
| Members | All Members, Dues & Renewals, Reports & Export |
| Administration | Registration & Payment Settings, Membership Settings, Admin Users, My Account |
| Session | Sign Out |

All Registrations provides server-paginated checkout, registration and transfer records. Review Duplicates opens from its own Registrations submenu. Pending & Incomplete uses the same ledger and limits it to rows without a submitted form. The paid subset opens records with the existing private continuation actions. Pending online entries expose the existing payment reminder in the record dialog.

Previous Payments to Approve opens the bank-transfer queue. The record-type selector sets the test or live scope. The queue defaults to awaiting approval. Use the status filter to see approved and rejected history. Open a submission to see the reported identity, bank reference, amount and date. Approved rows link to the resulting payment and any submitted registration. Both administrator roles can review individual submissions. Super Admin retains CSV bulk approval and manual test-entry deletion privileges.

Registration Reports & Export contains Registration Reports, Payment History, and the submitted-form report and export. Payment History also includes dues transactions. Members Reports & Export contains membership reports and reminders. The record dialog displays payment history at the individual record level.

Both administrator roles can open Admin Users to manage ordinary member accounts. Super Admin also sees privileged account controls and SMTP settings. Sign-in is at `/login` and the member workspace is at `/member`.

The registration, payment, member, renewal, member-account and duplicate lists use numbered pagination with Previous and Next controls. Their results scroll vertically inside the page. Page sizes and serial-number ordering retain the existing behavior.

**Administration → Recycle Bin** shows archived registrations, members, administrator accounts, payment attempts, bank submissions and dues entries. Use **Delete** on the relevant list and confirm the named entry. Both administrator roles can archive ordinary records. Only Super Admin can archive or restore other administrators. Recycle Bin entries can be reviewed, downloaded individually as CSV or restored.
