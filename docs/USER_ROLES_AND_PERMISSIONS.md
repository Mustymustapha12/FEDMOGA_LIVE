# User roles and permissions

| Role | Current access |
| --- | --- |
| Public | Read published registration configuration, start checkout, recover or continue registration through the relevant credential and identity checks, and request member activation or reset. |
| Member | Use a verified, enabled member account to see personal state and start and verify owned dues payments. Expired dues do not by themselves disable account sign-in. |
| Admin | Read admin records, configure registration fee and form and dues settings, approve single historical registration payments and manual dues, resend or remind, initiate member activation/reset, and deactivate ordinary member accounts. |
| Super Admin | Admin capabilities plus Paystack configuration, historical payment CSV preview and bulk approval, admin account creation and updates, member re-enabling and backfill, SMTP configuration, test and queue processing, and guarded test-data cleanup. |

`server/auth.ts` and `server/member-auth.ts` use separate opaque session cookies with stored token hashes, eight-hour expiration, HttpOnly, SameSite=Lax and Secure in production. Server checks enforce enabled/active state and matching auth versions. Password verification uses salted scrypt. JSON write handlers use the shared request-origin validation where they call `readJson`. Provider webhooks and bearer-protected jobs use separate authentication.

Admin updates use a transaction and a role-set lock to safeguard the last active Super Admin. Member enable/disable increments the auth version. The account-deactivation action is available in Admin Users for both administrator roles. Preserve the existing hierarchy and financial history, audit the actor, target, timestamp and outcome, and verify authorization through direct requests.

The registration and member detail APIs enforce the same backend administrator check before resolving IDs. Admin and Super Admin can open records. A visitor or a signed-in member cannot use these endpoints, including with a member's own ID. Detail responses are non-cacheable and omit password hashes, continuation credentials, session material and checkout URLs.

Admin and Super Admin can read normalized duplicate candidates and record an outcome through `/api/admin/registrations/duplicates`. Outcome writes use the existing origin checks and append an audit record. Members and signed-out users cannot read or write reviews. Public checkout conflict responses do not disclose stored references, checkout URLs or continuation credentials. Review outcomes do not release a contact or authorize transfer, merging or deletion.

Admin and Super Admin can query `GET /api/admin/members/list` and `GET /api/admin/dues/renewals`. Both endpoints enforce administrator authentication before returning non-cacheable data. Their powers to approve manual dues, edit existing dues settings, and request reminders or account links are unchanged. Re-enabling a deactivated member remains Super Admin-only. The member portal serves the signed-in member's own history, and member verification rejects a different member's payment reference.

## Confirmed account deactivation

| Actor | Ordinary member account | Other Admin | Other Super Admin | Own sign-in |
| --- | --- | --- | --- | --- |
| Admin | Can deactivate | Denied | Denied | Denied |
| Super Admin | Can deactivate | Can deactivate | Can deactivate while an active Super Admin remains | Denied |
| Member or visitor | Denied | Denied | Denied | Denied |

The `DELETE /api/admin/accounts` API performs a soft deactivation through existing account state. It requires the matching email and enforces role, origin and target checks. A member row using the actor's sign-in email is also protected. Admin account changes share an ordered role-set lock with updates, and the actor's current authorization is checked before the write. The backend rejects self-deactivation, self-demotion and removal of the last active Super Admin.

Successful deactivation increments the authentication version and revokes stored session rows. Members lose their stored password and unused activation/reset tokens. Admin passwords become unusable. Super Admin can re-enable a member, who must set a new password through a fresh link. To reactivate a deactivated Admin, supply a new password before enabling the account. Member and administrator identities remain reserved. Financial and registration records keep their existing links.

Successful actions append `account.deactivation.succeeded` in the same transaction. Known target denials initiated by authenticated administrators append `account.deactivation.denied`. Signed-out users and members cannot invoke the API. SMTP settings, connection verification and sending an explicit test message remain server-authorized Super Admin actions.

Both administrator roles can use the report, streaming CSV, and dues reminder endpoints. Reminder previews are tied to the initiating administrator and require explicit same-origin confirmation. Members and visitors cannot access reports, exports, or reminder history. SMTP configuration remains Super Admin-only. Both administrator roles can send eligible queued mail and retry eligible failed mail immediately.

Admin and Super Admin can reset the password of an enabled member with a verified email from **Admin Users → Member accounts**. A direct reset requires confirming the member's email, revokes sessions and outstanding account links, and records the administrator email and member ID in the audit event. The separate administrator password reset stays Super Admin-only.

For enabled members awaiting email verification, Admin Users shows **Send activation email**. Both administrator roles can submit a private activation link immediately. The member uses that link to verify their email and choose their password.
