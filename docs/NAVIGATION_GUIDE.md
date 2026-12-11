# Navigation guide

The current admin sidebar is defined in `app/admin-navigation.tsx` and content is routed through `app/portal.tsx`. Registrations includes Paid Registrations, Pending Payment, Paid — Finish Registration, Payment History, Approve Previous Payment, Reports & Export and Registration Form. Members now includes All Members, Dues & Renewals and Reports & Export. Administration includes Registration & Payment Settings, Membership Settings, My Account and Admin Users. Both administrator roles can open Admin Users to manage ordinary member accounts. Super Admin also sees privileged account controls and the SMTP section in Registration & Payment Settings. Sign-in is at `/login` and members use `/member`.

All Members contains the status, renewal plan, expiry and contact filters. Dues & Renewals links directly to filtered member groups for expiry and dues monitoring, and to Membership Settings for prices, grace days and bank approvals.

## Approved target

| Section | Entries |
| --- | --- |
| Dashboard | Overview, Pending tasks, Important figures |
| Registrations | All Registrations, Pending & Incomplete, Previous Payments to Approve, Reports & Export, Registration Form |
| Members | All Members, Dues & Renewals, Reports & Export |
| Administration | Registration & Payment Settings, Membership Settings, Admin Users, My Account |
| Session | Sign Out |

In the target design, payment method and status are filters in All Registrations, and payment history appears within the individual record. Reuse the existing manual approval workflow and preserve relevant permissions, layouts and branding.
