import { POST as recoverCheckout } from "../app/api/paystack/recover/route";
import {
  archiveEntry,
  resolveUnpaidAttempt,
  restoreEntry,
} from "../server/recycle-bin";
import type { Admin } from "../server/auth";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  normalizeRegistrationEmail,
  normalizeRegistrationPhone,
} from "../app/registration-identity";
import { database, getPool } from "../server/database";
import { hashPassword } from "../server/security";
import { defaultSections } from "../server/form";
import { encryptSecret, hashToken, putSetting, setting } from "../app/lib";
import { POST as initialize } from "../app/api/paystack/initialize/route";
import {
  assertRegistrationAvailable,
  type DuplicateReview,
} from "../server/registration-duplicates";

test("registration contact normalization handles Nigerian mobile formats and preserves email aliases", () => {
  assert.equal(
    normalizeRegistrationEmail("  Alta+Contact@Example.COM \t"),
    "alta+contact@example.com",
  );
  for (const phone of [
    "08012345678",
    "+234 801 234 5678",
    "00234-801-234-5678",
    "234 (0) 801.234.5678",
  ]) {
    assert.equal(normalizeRegistrationPhone(phone), "+2348012345678");
  }
  assert.equal(
    normalizeRegistrationPhone("+44 (20) 1234 5678"),
    "+442012345678",
  );
  assert.equal(normalizeRegistrationPhone("080-call-me"), "");
});

const base = process.env.FEDMOGA_APP_TEST_URL;
after(async () => {
  if (base) await getPool().end();
});

test(
  "registration review and prevention preserve historical matches and serialize duplicate requests",
  { skip: !base },
  async () => {
    assert.match(process.env.DB_NAME || "", /_test$/);
    assert.equal(process.env.ALLOW_LIVE_PAYMENTS, "false");
    const db = database();
    const slug = randomUUID();
    const now = new Date().toISOString();
    const password = "Synthetic-duplicate-password-123";
    const account = (part: string) => part + "-" + slug + "@example.invalid";
    const actualFetch = globalThis.fetch;
    const origin = process.env.APP_URL!;
    const keyBefore = await setting("paystack_test_secret");
    const formBefore = await setting("form");
    await putSetting("paystack_mode", "test");
    await putSetting(
      "paystack_test_secret",
      await encryptSecret("synthetic-provider-fixture"),
    );
    await putSetting("form", JSON.stringify({ sections: defaultSections }));

    type Identity = { name: string; email: string; phone: string };
    async function seed(
      identity: Identity,
      options: {
        registration?: boolean;
        manual?: boolean;
        mode?: "live" | "test";
        pending?: boolean;
        year?: string;
        dob?: string;
        date?: string;
        formEmail?: string;
      } = {},
    ) {
      const {
        registration,
        manual,
        mode = "test",
        pending,
        year,
        dob,
        date = now,
        formEmail,
      } = options;
      const id = randomUUID();
      const reference =
        (manual ? "FEDMOGA-MANUAL-" : "FEDMOGA-") + randomUUID();
      const token =
        pending || registration ? null : randomBytes(32).toString("hex");
      const expiry = token
        ? new Date(Date.now() + 86_400_000).toISOString()
        : null;
      await db
        .prepare(
          `INSERT INTO payments (id,full_name,email,phone,amount,status,created_at,completed,reference,mode,amount_kobo,token_hash,token_cipher,token_expires_at,paid_at)
      VALUES(?,?,?,?,5000,?,?,?,?,?,500000,?,?,?,?)`,
        )
        .bind(
          id,
          identity.name,
          identity.email,
          identity.phone,
          pending ? "PENDING" : "SUCCESS",
          date,
          registration ? 1 : 0,
          reference,
          mode,
          token ? await hashToken(token) : null,
          token ? await encryptSecret(token) : null,
          expiry,
          pending ? null : date,
        )
        .run();
      if (manual)
        await db
          .prepare(
            "INSERT INTO manual_payments(payment_id,external_reference,approved_by,approved_at) VALUES(?,?,?,?)",
          )
          .bind(id, "BANK-" + randomUUID(), process.env.SUPER_ADMIN_EMAIL, date)
          .run();
      const registrationId = registration ? randomUUID() : null;
      if (registrationId)
        await db
          .prepare(
            "INSERT INTO registrations(id,payment_id,number,answers,created_at) VALUES(?,?,?,?,?)",
          )
          .bind(
            registrationId,
            id,
            "DUP-TEST-" + randomUUID(),
            JSON.stringify({
              fullName: identity.name,
              email: formEmail || identity.email,
              phone: identity.phone,
              year,
              dob,
            }),
            date,
          )
          .run();
      return { id, reference, token, registrationId };
    }

    function call(path: string, body?: unknown, cookie?: string) {
      return actualFetch(base + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin,
          ...(body ? { "content-type": "application/json" } : {}),
          ...(cookie ? { cookie } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    }

    async function login(email: string, secret: string, role: string) {
      const response = await call("/api/auth/login", {
        email,
        password: secret,
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).role, role);
      const session = response.headers
        .getSetCookie()
        .find((cookie) =>
          cookie.startsWith(
            role === "MEMBER" ? "fedmoga_member_session=" : "fedmoga_session=",
          ),
        );
      assert.ok(session);
      return session.split(";")[0];
    }

    const request = (identity: Identity) =>
      new Request(origin + "/api/paystack/initialize", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(identity),
      });

    let providerCalls = 0;
    globalThis.fetch = async (input, init) => {
      if (String(input) !== "https://api.paystack.co/transaction/initialize")
        throw Error("Unexpected network call in duplicate checkout test");
      providerCalls++;
      const body = JSON.parse(String(init?.body));
      await new Promise((resolve) => setTimeout(resolve, 40));
      return Response.json({
        status: true,
        data: {
          authorization_url: "https://checkout.paystack.com/" + body.reference,
        },
      });
    };

    try {
      const email = account("historical");
      const older = await seed(
        {
          name: "Synthetic Historical One",
          email: "  " + email.toUpperCase() + "\t",
          phone: "08025001111",
        },
        {
          registration: true,
          date: "2026-01-02T00:00:00.000Z",
          formEmail: account("alternate-form"),
          year: "2001",
        },
      );
      const newer = await seed(
        { name: "Synthetic Historical Two", email, phone: "+234 802 500 2222" },
        { registration: true, date: "2026-01-03T00:00:00.000Z" },
      );
      const disabledEmail = account("disabled-member");
      await db
        .prepare(
          `INSERT INTO members(id,registration_id,email,name,phone,mode,enabled,created_at)
      VALUES(?,?,?,?,?,'test',0,?)`,
        )
        .bind(
          randomUUID(),
          older.registrationId,
          disabledEmail,
          "Synthetic Disabled Member",
          "08025009999",
          now,
        )
        .run();
      const holder = {
        name: "Synthetic Phone Holder",
        email: account("phone-holder"),
        phone: "08025003333",
      };
      const phoneOriginal = await seed(holder, {
        registration: true,
        date: "2026-01-04T00:00:00.000Z",
      });
      const sharedPhone = await seed(
        {
          name: "Synthetic Shared Household",
          email: account("shared"),
          phone: "+234 (802) 500-3333",
        },
        { pending: true },
      );
      const person = {
        name: "Synthetic Cohort Match",
        email: account("cohort-one"),
        phone: "08025004444",
      };
      const personalA = await seed(person, {
        registration: true,
        year: "2007",
        dob: "1990-01-02",
        date: "2026-01-04T00:00:00.000Z",
      });
      const personalB = await seed(
        { ...person, email: account("cohort-two"), phone: "08025005555" },
        { registration: true, year: "2007", dob: "1990-01-02" },
      );
      const memberSignIn = account("signed-in-member");
      await db
        .prepare(
          `INSERT INTO members(id,registration_id,email,name,phone,mode,password_hash,email_verified_at,created_at)
      VALUES(?,?,?,?,?,'test',?,?,?)`,
        )
        .bind(
          randomUUID(),
          personalA.registrationId,
          memberSignIn,
          person.name,
          person.phone,
          await hashPassword(password),
          now,
          now,
        )
        .run();

      const prior = {
        name: "Synthetic Paid Continuation",
        email: account("continue"),
        phone: "08025006666",
      };
      const receipt = await seed(prior, { manual: true });
      for (const candidate of [
        {
          name: "Different Name",
          email: " " + email.toUpperCase() + " ",
          phone: "08025007777",
        },
        {
          name: "Different Name",
          email: disabledEmail.toUpperCase(),
          phone: "08025007777",
        },
        {
          name: "Different Name",
          email: account("alternate-form"),
          phone: "08025007777",
        },
        {
          ...holder,
          email: account("tried-another-email"),
          phone: "+234-802-500-3333",
        },
        {
          ...prior,
          email: prior.email.toUpperCase(),
          phone: "00234 802 500 6666",
        },
      ]) {
        const response = await initialize(request(candidate));
        assert.equal(response.status, 409, await response.clone().text());
        const conflict = await response.text();
        assert.doesNotMatch(conflict, /authorizationUrl|"reference"|"token"/);
      }
      assert.equal(providerCalls, 0);
      const recovered = await call("/api/paystack/recover", {
        email: " " + prior.email.toUpperCase() + " ",
        reference: receipt.reference,
      });
      assert.equal(recovered.status, 200);
      const recoveredToken = (await recovered.json()).token;
      assert.equal(recoveredToken, receipt.token);

      function answers(identity: Identity) {
        return Object.fromEntries(
          defaultSections.flatMap((section) =>
            section.fields.map((field) => [
              field.id,
              field.type === "checkbox"
                ? true
                : field.type === "date"
                  ? "1990-01-03"
                  : field.type === "number"
                    ? "2008"
                    : field.id === "email"
                      ? identity.email
                      : "Synthetic",
            ]),
          ),
        );
      }
      const continued = await call("/api/register", {
        paymentId: receipt.id,
        token: recoveredToken,
        answers: answers(prior),
      });
      assert.equal(continued.status, 200, await continued.clone().text());
      const completed = await continued.json();
      assert.ok(completed.badgeUrl);
      const registrationBadge = await call(completed.badgeUrl);
      assert.equal(registrationBadge.status, 200);
      assert.equal(
        registrationBadge.headers.get("content-type"),
        "application/pdf",
      );
      assert.equal(
        (await call("/api/member/badge?preview=invalid")).status,
        403,
      );
      assert.equal(typeof completed.badgeSent, "boolean");
      const queuedBadge = await db
        .prepare(
          "SELECT j.id FROM email_jobs j JOIN members m ON m.id=j.member_id WHERE m.registration_id=? AND j.dedupe_key LIKE 'member-badge:%'",
        )
        .bind(completed.id)
        .first();
      assert.equal(queuedBadge, null);
      const alreadyRegistered = await call("/api/paystack/recover", {
        email: prior.email,
        reference: receipt.reference,
      });
      assert.equal(alreadyRegistered.status, 200);
      assert.deepEqual(await alreadyRegistered.json(), {
        registrationComplete: true,
      });

      assert.equal(
        (
          await call("/api/register", {
            paymentId: receipt.id,
            token: recoveredToken,
            answers: answers(prior),
          })
        ).status,
        403,
      );
      const receiptCount = await db
        .prepare("SELECT COUNT(*) AS n FROM payments WHERE email=?")
        .bind(prior.email)
        .first<{ n: number }>();
      assert.equal(receiptCount?.n, 1);

      const family = {
        name: "Synthetic Phone Holder Junior",
        email: account("family"),
        phone: "+234 802 500 3333",
      };
      assert.equal((await initialize(request(family))).status, 200);
      const familyReceipt = await seed(family, { manual: true });
      assert.equal(
        (
          await call("/api/register", {
            paymentId: familyReceipt.id,
            token: familyReceipt.token,
            answers: answers(family),
          })
        ).status,
        200,
      );
      const similarName = {
        ...person,
        email: account("third-cohort"),
        phone: "08025008888",
      };
      assert.equal((await initialize(request(similarName))).status, 200);
      const independentMode = {
        name: "Synthetic Other Mode",
        email: account("mode"),
        phone: "08025008999",
      };
      await seed(independentMode, { mode: "live", registration: true });
      assert.equal((await initialize(request(independentMode))).status, 200);
      assert.equal(providerCalls, 3);

      const parallel = {
        name: "Synthetic Concurrent Email",
        email: account("parallel"),
        phone: "08025009000",
      };
      const byEmail = await Promise.all([
        initialize(request(parallel)),
        initialize(
          request({
            ...parallel,
            email: " " + parallel.email.toUpperCase() + " ",
            phone: "08025009001",
          }),
        ),
      ]);
      assert.deepEqual(byEmail.map((r) => r.status).sort(), [200, 409]);
      const samePhone = {
        name: "Synthetic Concurrent Phone",
        email: account("phone-one"),
        phone: "08025009100",
      };
      const byPhone = await Promise.all([
        initialize(request(samePhone)),
        initialize(
          request({
            ...samePhone,
            email: account("phone-two"),
            phone: "+234 (802) 500-9100",
          }),
        ),
      ]);
      assert.deepEqual(byPhone.map((r) => r.status).sort(), [200, 409]);
      assert.equal(providerCalls, 5);
      const checkoutRows = await db
        .prepare("SELECT COUNT(*) AS n FROM payments WHERE email IN (?,?,?)")
        .bind(parallel.email, samePhone.email, account("phone-two"))
        .first<{ n: number }>();
      assert.equal(checkoutRows?.n, 2);

      const paidTwice = {
        name: "Synthetic Two Verified Receipts",
        email: account("paid-twice"),
        phone: "08025009200",
      };
      const preA = await seed(paidTwice, { manual: true });
      const preB = await seed(
        {
          ...paidTwice,
          email: account("paid-twice-other"),
          phone: "+2348025009200",
        },
        { manual: true },
      );
      const submitted = await Promise.all(
        [preA, preB].map((row) =>
          call("/api/register", {
            paymentId: row.id,
            token: row.token,
            answers: answers(paidTwice),
          }),
        ),
      );
      assert.deepEqual(submitted.map((r) => r.status).sort(), [200, 409]);
      const { results: initialReceipts } = await db
        .prepare("SELECT status,completed FROM payments WHERE id IN (?,?)")
        .bind(preA.id, preB.id)
        .all<{ status: string; completed: number }>();
      assert.ok(initialReceipts.every(({ status }) => status === "SUCCESS"));
      assert.equal(
        initialReceipts.reduce((count, { completed }) => count + completed, 0),
        1,
      );

      const root = await login(
        process.env.SUPER_ADMIN_EMAIL!,
        process.env.SUPER_ADMIN_PASSWORD!,
        "SUPER_ADMIN",
      );
      const adminEmail = account("dup-admin");
      assert.equal(
        (
          await call(
            "/api/admin/users",
            { email: adminEmail, password, role: "ADMIN" },
            root,
          )
        ).status,
        200,
      );
      const admin = await login(adminEmail, password, "ADMIN");
      const member = await login(memberSignIn, password, "MEMBER");
      const awaitingRef = "BANK-PREVIEW-" + randomUUID();
      const awaiting = await call(
        "/api/admin/payments/manual",
        {
          action: "preview",
          csv:
            "name,email,phone,amount,paid_date,reference\nSynthetic Awaiting," +
            account("awaiting") +
            ",08025009300,5000,2026-01-01," +
            awaitingRef,
        },
        root,
      );
      assert.equal(awaiting.status, 200);
      assert.equal(
        (await awaiting.json()).entries[0].externalReference,
        awaitingRef.toUpperCase(),
      );
      assert.equal(
        await db
          .prepare("SELECT id FROM payments WHERE email=?")
          .bind(account("awaiting"))
          .first(),
        null,
      );
      const endpoint = "/api/admin/registrations/duplicates";
      const review = {
        mode: "test",
        first: older.id,
        second: newer.id,
        outcome: "different_people",
      };
      for (const unauthorized of [undefined, member]) {
        assert.equal(
          (await call(endpoint + "?mode=test", undefined, unauthorized)).status,
          401,
        );
        assert.equal((await call(endpoint, review, unauthorized)).status, 401);
      }
      async function allPairs(cookie: string) {
        const pairs: DuplicateReview["pairs"] = [];
        for (let page = 1; ; page++) {
          const response = await call(
            endpoint + "?mode=test&page=" + page,
            undefined,
            cookie,
          );
          assert.equal(response.status, 200);
          assert.equal(response.headers.get("cache-control"), "no-store");
          const body: DuplicateReview = await response.json();
          pairs.push(...body.pairs);
          if (body.page * body.size >= body.total) return pairs;
        }
      }
      const find = (pairs: DuplicateReview["pairs"], a: string, b: string) =>
        pairs.find(
          (pair) => pair.first.paymentId === a && pair.second.paymentId === b,
        );
      for (const role of [admin, root]) {
        const pairs = await allPairs(role);
        const exact = find(pairs, older.id, newer.id);
        assert.ok(exact);
        assert.ok(
          exact?.reasons.some(
            (reason) => reason.kind === "email" && reason.value === email,
          ),
        );
        assert.equal(exact.first.member?.email, disabledEmail);
        assert.equal(exact.first.member?.enabled, false);
        const findGroup = (a: string, b: string) =>
          pairs.find(
            (pair) =>
              pair.candidates.some((row) => row.paymentId === a) &&
              pair.candidates.some((row) => row.paymentId === b),
          );
        assert.ok(findGroup(phoneOriginal.id, sharedPhone.id));
        assert.ok(findGroup(personalA.id, personalB.id));
      }
      const merge = {
        ...review,
        outcome: "same_person",
        primary: newer.id,
        fields: {
          fullName: "Synthetic Combined Record",
          email,
          phone: "08025002222",
          year: "2002",
        },
        confirmed: true,
        expected: [null, null],
      };
      assert.equal(
        (await call(endpoint, { ...merge, confirmed: false }, admin)).status,
        400,
      );
      assert.equal((await call(endpoint, merge, member)).status, 401);
      assert.equal((await call(endpoint, review, admin)).status, 200);
      assert.equal(find(await allPairs(root), older.id, newer.id), undefined);
      assert.equal((await call(endpoint, merge, admin)).status, 409);
      assert.equal(
        (
          await db
            .prepare(
              "SELECT COUNT(*) AS n FROM registration_consolidations WHERE payment_id IN (?,?)",
            )
            .bind(older.id, newer.id)
            .first<{ n: number }>()
        )?.n,
        0,
      );
      assert.equal(
        (await call(endpoint, { ...review, outcome: "uncertain" }, root))
          .status,
        200,
      );
      assert.equal(find(await allPairs(admin), older.id, newer.id), undefined);
      assert.equal(
        (await call(endpoint, { ...review, second: personalB.id }, admin))
          .status,
        404,
      );
      const secondMemberId = randomUUID(),
        duesId = randomUUID();
      await db
        .prepare(
          "INSERT INTO members(id,registration_id,email,name,phone,mode,created_at) VALUES(?,?,?,?,?,'test',?)",
        )
        .bind(
          secondMemberId,
          newer.registrationId,
          account("combined-member"),
          "Synthetic Second Member",
          "08025002222",
          now,
        )
        .run();
      await db
        .prepare(
          "INSERT INTO dues_payments(id,member_id,reference,plan,amount_kobo,mode,source,status,created_at) VALUES(?,?,?,'monthly',500000,'test','Manual','SUCCESS',?)",
        )
        .bind(duesId, secondMemberId, "FEDMOGA-DUES-" + randomUUID(), now)
        .run();
      const ledgerBefore = await db
        .prepare(
          "SELECT p.id,p.reference,p.email,r.id AS registration,m.id AS member,m.email AS memberEmail FROM payments p JOIN registrations r ON r.payment_id=p.id JOIN members m ON m.registration_id=r.id WHERE p.id IN (?,?) ORDER BY p.id",
        )
        .bind(older.id, newer.id)
        .all();
      const outcome = await call(endpoint, merge, admin);
      assert.equal(outcome.status, 200, await outcome.text());
      assert.equal((await call(endpoint, merge, root)).status, 409);
      assert.equal((await call(endpoint, review, admin)).status, 409);
      const ledgerAfter = await db
        .prepare(
          "SELECT p.id,p.reference,p.email,r.id AS registration,m.id AS member,m.email AS memberEmail FROM payments p JOIN registrations r ON r.payment_id=p.id JOIN members m ON m.registration_id=r.id WHERE p.id IN (?,?) ORDER BY p.id",
        )
        .bind(older.id, newer.id)
        .all();
      assert.deepEqual(ledgerAfter, ledgerBefore);
      assert.equal(
        (
          await db
            .prepare("SELECT member_id FROM dues_payments WHERE id=?")
            .bind(duesId)
            .first<{ member_id: string }>()
        )?.member_id,
        secondMemberId,
      );
      const result = await call(
        "/api/admin/registrations/detail?paymentId=" + older.id,
        undefined,
        admin,
      );
      assert.equal(result.status, 200);
      const detail = await result.json();
      assert.equal(detail.consolidation.primary, newer.id);
      assert.equal(
        detail.consolidation.profile.fullName,
        merge.fields.fullName,
      );
      assert.equal(detail.consolidation.sources.length, 2);
      const audit = await db
        .prepare(
          "SELECT actor,target FROM audit_logs WHERE action='registration.duplicate.consolidated' AND target LIKE ?",
        )
        .bind("%" + newer.id + "%")
        .first<{ actor: string; target: string }>();
      assert.equal(audit?.actor, adminEmail);
      assert.equal(JSON.parse(audit?.target ?? "{}").primary, newer.id);
      const list =
        "/api/admin/reports?kind=registrations&mode=test&recordView=combined&name=" +
        encodeURIComponent(merge.fields.fullName);
      const combinedReport = await call(list, undefined, root);
      assert.equal(combinedReport.status, 200);
      const combined = await combinedReport.json();
      assert.equal(combined.total, 1);
      assert.equal(combined.rows[0].paymentId, newer.id);
      const originals = await call(
        "/api/admin/reports?kind=registrations&mode=test&name=Synthetic%20Historical",
        undefined,
        root,
      );
      assert.ok((await originals.json()).total >= 2);
      assert.equal(
        (await initialize(request({ ...holder, email, phone: "08025000001" })))
          .status,
        409,
      );
      assert.equal(providerCalls, 5);
      const original = await db
        .prepare("SELECT email,completed FROM payments WHERE id=?")
        .bind(older.id)
        .first<{ email: string; completed: number }>();
      assert.equal(original?.email, "  " + email.toUpperCase() + "\t");
      assert.equal(original?.completed, 1);
      const rootActor = await db
        .prepare(
          "SELECT id,email,role,active,auth_version FROM admins WHERE email=?",
        )
        .bind(process.env.SUPER_ADMIN_EMAIL)
        .first<Admin>();
      const operator = await db
        .prepare(
          "SELECT id,email,role,active,auth_version FROM admins WHERE email=?",
        )
        .bind(adminEmail)
        .first<Admin>();
      assert.ok(rootActor && operator);
      const retryIdentity = {
        name: "Synthetic Checkout Retry",
        email: account("unpaid-retry"),
        phone: "08056001973",
      };
      const unpaid = await seed(retryIdentity, {
        pending: true,
        date: "2026-01-01T00:00:00.000Z",
      });
      const archived = await archiveEntry(operator, {
        kind: "payment",
        id: unpaid.id,
        confirmed: true,
      });
      const resolution = {
        id: archived.id,
        reference: unpaid.reference,
        confirmed: true,
      };
      assert.equal((await initialize(request(retryIdentity))).status, 409);
      await assert.rejects(
        resolveUnpaidAttempt(operator, resolution, "purge"),
        { status: 403 },
      );
      const initializeFixture = globalThis.fetch;
      let providerStatus = "success";
      globalThis.fetch = async (input, init) => {
        if (
          String(input) ===
          "https://api.paystack.co/transaction/verify/" + unpaid.reference
        ) {
          if (providerStatus === "missing")
            return Response.json(
              { status: false, message: "Transaction reference not found" },
              { status: 400 },
            );
          return Response.json({
            status: true,
            data: {
              reference: unpaid.reference,
              domain: "test",
              status: providerStatus,
            },
          });
        }
        return initializeFixture(input, init);
      };
      await assert.rejects(
        resolveUnpaidAttempt(rootActor, resolution, "purge"),
        { status: 409 },
      );
      providerStatus = "pending";
      await assert.rejects(
        resolveUnpaidAttempt(rootActor, resolution, "release"),
        { status: 409 },
      );
      await db
        .prepare(
          "INSERT INTO checkout_links(payment_id,authorization_url) VALUES(?,?)",
        )
        .bind(unpaid.id, "https://checkout.paystack.com/synthetic")
        .run();
      const checkCheckout = () =>
        recoverCheckout(
          new Request(origin + "/api/paystack/recover", {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify({
              email: retryIdentity.email,
              reference: unpaid.reference,
            }),
          }),
        );
      await restoreEntry(rootActor, { id: archived.id, confirmed: true });
      assert.equal((await checkCheckout()).status, 409);
      providerStatus = "abandoned";
      const resumable = await checkCheckout();
      assert.equal(resumable.status, 200);
      assert.equal((await resumable.json()).checkoutReleased, true);
      await assertRegistrationAvailable(db, "test", retryIdentity);
      const unpurged = await archiveEntry(rootActor, {
        kind: "payment",
        id: unpaid.id,
        confirmed: true,
      });
      resolution.id = unpurged.id;
      await assert.rejects(
        resolveUnpaidAttempt(rootActor, resolution, "purge"),
        { status: 409 },
      );
      await resolveUnpaidAttempt(rootActor, resolution, "release");
      await db
        .prepare("DELETE FROM checkout_links WHERE payment_id=?")
        .bind(unpaid.id)
        .run();
      providerStatus = "missing";
      await resolveUnpaidAttempt(rootActor, resolution, "release");
      assert.equal(
        (
          await db
            .prepare("SELECT status FROM payments WHERE id=?")
            .bind(unpaid.id)
            .first<{ status: string }>()
        )?.status,
        "FAILED",
      );
      await assertRegistrationAvailable(db, "test", retryIdentity);
      await resolveUnpaidAttempt(rootActor, resolution, "purge");
      assert.equal(
        await db
          .prepare("SELECT id FROM payments WHERE id=?")
          .bind(unpaid.id)
          .first(),
        null,
      );
      assert.equal(
        await db
          .prepare("SELECT id FROM recycle_batches WHERE id=?")
          .bind(archived.id)
          .first(),
        null,
      );
      assert.equal((await initialize(request(retryIdentity))).status, 200);
      const paidBatch = await archiveEntry(rootActor, {
        kind: "payment",
        id: older.id,
        confirmed: true,
      });
      await assert.rejects(
        resolveUnpaidAttempt(
          rootActor,
          { id: paidBatch.id, reference: older.reference, confirmed: true },
          "purge",
        ),
        { status: 409 },
      );
      assert.ok(
        await db
          .prepare("SELECT id FROM registrations WHERE payment_id=?")
          .bind(older.id)
          .first(),
      );
    } finally {
      globalThis.fetch = actualFetch;
      await putSetting("paystack_test_secret", keyBefore);
      await putSetting("form", formBefore);
    }
  },
);
