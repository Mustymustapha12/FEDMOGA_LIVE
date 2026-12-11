# User roles and permissions

| Role | Current access |
| --- | --- |
| Public | Read published registration configuration, start checkout, recover or continue registration through the relevant credential and identity checks, and request member activation or reset. |
| Member | Use a verified, enabled member account to see personal state and start and verify owned dues payments. Expired dues do not by themselves disable account sign-in. |
| Admin | Read admin records, configure registration fee and form and dues settings, approve single historical registration payments and manual dues, resend or remind, and initiate member activation/reset. |
| Super Admin | Admin capabilities plus Paystack configuration, historical payment CSV preview and bulk approval, admin account creation and updates, member enable/disable and backfill, SMTP test and queue processing, and guarded test-data cleanup. |

`server/auth.ts` and `server/member-auth.ts` use separate opaque session cookies with stored token hashes, eight-hour expiration, HttpOnly, SameSite=Lax and Secure in production. Server checks enforce enabled/active state and matching auth versions. Password verification uses salted scrypt. JSON write handlers use the shared request-origin validation where they call `readJson`. Provider webhooks and bearer-protected jobs use separate authentication.

Admin updates use a transaction and a role-set lock to safeguard the last active Super Admin. Member enable/disable increments the auth version. The requested account-removal action, self-removal guard and Admin authority over member removal are planned. Preserve the existing hierarchy and financial history, audit the actor, target, timestamp and outcome, and verify authorization through direct requests.

The registration and member detail APIs enforce the same backend administrator check before resolving IDs. Admin and Super Admin can open records. A visitor or a signed-in member cannot use these endpoints, including with a member's own ID. Detail responses are non-cacheable and omit password hashes, continuation credentials, session material and checkout URLs.

Admin and Super Admin can read normalized duplicate candidates and record an outcome through `/api/admin/registrations/duplicates`. Outcome writes use the existing origin checks and append an audit record. Members and signed-out users cannot read or write reviews. Public checkout conflict responses do not disclose stored references, checkout URLs or continuation credentials. Review outcomes do not release a contact or authorize transfer, merging or deletion.

Admin and Super Admin can query `GET /api/admin/members/list` and `GET /api/admin/dues/renewals`. Both endpoints enforce administrator authentication before returning non-cacheable data. Their powers to approve manual dues, edit existing dues settings, and request reminders or account links are unchanged. Enable and disable remains Super Admin-only. The member portal serves the signed-in member's own history, and member verification rejects a different member's payment reference.
