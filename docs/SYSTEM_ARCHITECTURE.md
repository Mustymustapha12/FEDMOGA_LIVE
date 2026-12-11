# System architecture

`package.json` pins Next.js 16.5.1, React 19.2.6 and mysql2 3.26.5, and declares Node.js >=22.13. TypeScript 5.9 and Nodemailer 10.6.5 are declared dependencies. Browser components under `app/` call App Router handlers. MySQL is accessed from server modules using pooled prepared statements and explicit transactions. There is no ORM or separate API service in this checkout.

| Entry point | Implementation |
| --- | --- |
| `/`, `/admin` | `app/portal.tsx` handles registration, form completion and admin screens via `app/dashboard.tsx`. |
| `/login`, `/member` | Unified sign-in page, plus the member portal for account state and dues. |
| `/api/config`, `/api/register`, `/api/test-payment` | Public registration configuration, final submission, and the disabled legacy simulator (HTTP 410). |
| `/api/auth/{login,logout,password,session}` | Admin authentication and unified session handling. |
| `/api/member/{login,logout,state,account/request,account/complete}` | Member sessions, self-service account activation and reset. |
| `/api/paystack/{initialize,callback,webhook,continue,recover,resume}` | Registration checkout, provider callbacks, verification and continuation or recovery. |
| `/api/dues/{initialize,callback,verify}` | Member dues checkout and verification. |
| `/api/admin/registrations/detail`, `/api/admin/members/detail` | Admin-only on-demand registration and member record views. |
| `/api/admin/{state,settings,users}` | Administrative state, registration/Paystack settings and privileged account management. |
| `/api/admin/payments/{manual,link,remind,resend,delete-manual-test}` | Manual review/approval, continuation and reminders, and restricted test cleanup. |
| `/api/admin/members/{state,action,migrate,settings}`, `/api/admin/dues/manual` | Member reporting and actions, account backfill, dues settings and manual dues. |
| `/api/admin/email/{test,process}`, `/api/jobs/run` | SMTP test, queue processing and bearer-protected scheduled work. |
| `/api/health`, `/api/admin/test-data/clear` | Runtime configuration diagnostics and Super Admin test cleanup. |

Key modules include `app/lib.ts` for settings and shared server functions, `app/paystack.ts` for registration payment verification, and `server/{schema,database,auth,member-auth,calendar,dues,email,mail-jobs}.ts` for persistence and domain logic.
