# Registration workflow

1. Public checkout collects payer name, email and phone. Paystack initialization stores a pending payment under a generated reference. Previous payments can instead enter through a verified manual approval.
2. Payment confirmation creates a private continuation credential. A successful payment can remain incomplete until a form is submitted. Recovery and continuation belong to the original payment.
3. `/api/register` locks the payment record, checks success and the credential hash and expiry, validates configured form answers against the payment identity, inserts the registration, marks the payment completed and attempts member creation in the transaction. An existing member with the same email and mode prevents a second member row while allowing the registration to complete. The database allows one registration per payment.
4. The registration form, validation and admin publishing are backed by `server/form.ts`, `app/form-config.ts` and the settings API.

The registration report renders inline details. The field labeled “Payment reference” uses the payment ID. The card lacks complete payment history. The member View also needs a full profile entry point. Reproduce these paths on staging using distinct registration, payment and member IDs.

Planned work includes independent status, method and completion filters, name/email/phone search, date range and configurable pagination defaulting to 25. Add normalized email and Nigerian telephone matching, duplicate review for both administrator roles, and concurrency-safe prevention. Test local and international phone formats and simultaneous submissions. Audit legacy collisions before any constraint. Paid incomplete records must resume their original registration.
