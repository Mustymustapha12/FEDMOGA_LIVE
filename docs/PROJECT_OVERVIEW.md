# Project overview

FEDMOGA_LIVE supports payment-first registration and membership administration for FEDMOGA. The source baseline audited for this documentation is `2b3ca6ddbabbb8b6fd4438596fa0dd8a38f7f4b5` on `main`.

| State | Scope |
| --- | --- |
| Implemented | Configurable registration form and fee, Paystack checkout and verification, approved historical bank transfers, one-use registration links, member activation and reset, calendar renewals, manual dues approvals, branded email and filtered CSV. |
| Partial | Sidebar layout differs from the approved navigation. Registration detail is inline and displays a payment ID as a reference. The member list lacks a full account View. Existing exports have different source datasets and payment state is capped. Administrator-initiated reminders lack the requested outstanding eligibility and batch safeguards. |
| Planned | Full record views, unified registration filters and pagination, normalized duplicate review and prevention, dues and member management improvements, account removal safeguards, Super Admin SMTP configuration, complete exports and individual and bulk reminders. |

Read [architecture](SYSTEM_ARCHITECTURE.md) for entry points and [handover](AI_DEVELOPMENT_CONTEXT.md) for dependencies and outstanding decisions. The source does not establish current production data, deployment settings, or backup status.
