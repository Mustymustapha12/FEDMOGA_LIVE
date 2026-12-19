import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { database, getPool } from "../server/database";
import { addDays, today } from "../server/calendar";
import { hashPassword } from "../server/security";
import { putSetting } from "../app/lib";
import type { MemberDetail, RegistrationDetail } from "../server/admin-records";

const base = process.env.FEDMOGA_APP_TEST_URL;
after(async () => {
  if (base) await getPool().end();
});

test(
  "admin Views resolve the selected IDs, preserve payment history and protect private records",
  { skip: !base },
  async () => {
    assert.match(process.env.DB_NAME || "", /_test$/);
    const db = database();
    const runId = randomUUID();
    const now = new Date().toISOString();
    const date = today();
    await putSetting("dues_collection_start", "2000-01-01");
    await putSetting("dues_monthly", "1100");
    await putSetting("dues_quarterly", "2700");
    await putSetting("dues_annually", "8500");
    await putSetting("dues_grace_days", "30");

    function call(path: string, cookie?: string, body?: unknown) {
      return fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin: process.env.APP_URL!,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "manual",
      });
    }

    async function signIn(email: string, password: string, role: string) {
      const response = await call("/api/auth/login", undefined, {
        email,
        password,
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).role, role);
      const session = response.headers
        .getSetCookie()
        .find((value) =>
          value.startsWith(
            role === "MEMBER" ? "fedmoga_member_session=" : "fedmoga_session=",
          ),
        );
      assert.ok(session);
      return session.split(";")[0];
    }

    const password = "Synthetic-view-password-123";
    const identity = (name: string) => ({
      name: `View fixture ${name}`,
      email: `${name}-${runId}@example.invalid`,
      phone: "08000000000",
    });
    type Identity = ReturnType<typeof identity>;
    async function payment(
      person: Identity,
      status: "PENDING" | "SUCCESS",
      mode = "test",
      completed = false,
    ) {
      const id = randomUUID();
      const reference = "FEDMOGA-" + randomUUID();
      await db
        .prepare(
          `INSERT INTO payments(id,full_name,email,phone,amount,status,created_at,completed,reference,mode,amount_kobo,paid_at)
      VALUES(?,?,?,?,5000,?,?,?,?,?,500000,?)`,
        )
        .bind(
          id,
          person.name,
          person.email,
          person.phone,
          status,
          now,
          completed ? 1 : 0,
          reference,
          mode,
          status === "SUCCESS" ? now : null,
        )
        .run();
      return { id, reference };
    }
    async function registration(paymentId: string, year: string) {
      const id = randomUUID();
      const number = "VIEW-" + randomUUID();
      await db
        .prepare(
          "INSERT INTO registrations(id,payment_id,number,answers,created_at) VALUES(?,?,?,?,?)",
        )
        .bind(
          id,
          paymentId,
          number,
          JSON.stringify({ year, city: "Synthetic City", consent: true }),
          now,
        )
        .run();
      return { id, number };
    }
    async function member(
      person: Identity,
      registrationId: string,
      preferredPlan: string,
      paidUntil: string | null,
    ) {
      const id = randomUUID();
      await db
        .prepare(
          `INSERT INTO members(id,registration_id,email,name,phone,mode,password_hash,email_verified_at,preferred_plan,paid_until,created_at)
      VALUES(?,?,?,?,?,'test',?,?,?,?,?)`,
        )
        .bind(
          id,
          registrationId,
          person.email,
          person.name,
          person.phone,
          await hashPassword(password),
          now,
          preferredPlan,
          paidUntil,
          now,
        )
        .run();
      return id;
    }

    const activePerson = identity("active");
    const paid = await payment(activePerson, "SUCCESS", "test", true);
    const complete = await registration(paid.id, "2005");
    const pending = await payment(activePerson, "PENDING");
    const retry = await payment(activePerson, "SUCCESS");
    await db
      .prepare("UPDATE payments SET token_hash=?,token_cipher=? WHERE id=?")
      .bind("a".repeat(64), "synthetic-ciphertext", retry.id)
      .run();
    const otherMode = await payment(activePerson, "PENDING", "live");
    const sharedEmail = await payment(
      { ...activePerson, name: "Different fixture" },
      "PENDING",
    );
    const otherRegistrationPayment = await payment(
      activePerson,
      "SUCCESS",
      "test",
      true,
    );
    await registration(otherRegistrationPayment.id, "2006");
    const currentEnd = addDays(date, 5);
    const earlyEnd = addDays(currentEnd, 31);
    const activeId = await member(
      activePerson,
      complete.id,
      "monthly",
      earlyEnd,
    );
    for (const [start, end] of [
      [addDays(date, -2), currentEnd],
      [addDays(currentEnd, 1), earlyEnd],
    ]) {
      await db
        .prepare(
          `INSERT INTO dues_payments(id,member_id,reference,plan,amount_kobo,charged_kobo,mode,source,status,period_start,period_end,created_at,paid_at)
      VALUES(?,?,?,'monthly',110000,111500,'test','Paystack','SUCCESS',?,?,?,?)`,
        )
        .bind(
          randomUUID(),
          activeId,
          "FEDMOGA-DUES-" + randomUUID(),
          start,
          end,
          now,
          now,
        )
        .run();
    }

    const owingPerson = identity("owing");
    const approved = await payment(owingPerson, "SUCCESS", "test", true);
    const bankReference = "BANK-VIEW-" + runId;
    await db
      .prepare(
        "INSERT INTO manual_payments(payment_id,external_reference,approved_by,approved_at) VALUES(?,?,?,?)",
      )
      .bind(approved.id, bankReference, process.env.SUPER_ADMIN_EMAIL, now)
      .run();
    const owingReg = await registration(approved.id, "2007");
    const owingId = await member(owingPerson, owingReg.id, "quarterly", null);
    const overduePerson = identity("overdue");
    const overduePayment = await payment(
      overduePerson,
      "SUCCESS",
      "test",
      true,
    );
    const overdueReg = await registration(overduePayment.id, "2008");
    const overdueId = await member(
      overduePerson,
      overdueReg.id,
      "annually",
      addDays(date, -10),
    );
    const standalone = await payment(identity("pending"), "PENDING");

    const root = await signIn(
      process.env.SUPER_ADMIN_EMAIL!,
      process.env.SUPER_ADMIN_PASSWORD!,
      "SUPER_ADMIN",
    );
    const adminEmail = identity("admin").email;
    assert.equal(
      (
        await call("/api/admin/users", root, {
          email: adminEmail,
          password,
          role: "ADMIN",
        })
      ).status,
      200,
    );
    const admin = await signIn(adminEmail, password, "ADMIN");
    const ordinaryMember = await signIn(activePerson.email, password, "MEMBER");
    const registrations = "/api/admin/registrations/detail?";
    const members = "/api/admin/members/detail?";

    for (const role of [undefined, ordinaryMember]) {
      for (const path of [
        registrations + "registrationId=" + complete.id,
        registrations + "paymentId=" + approved.id,
        members + "id=" + activeId,
        members + "id=" + owingId,
      ]) {
        assert.equal((await call(path, role)).status, 401);
      }
    }

    async function view<T>(path: string, role: string): Promise<T> {
      const response = await call(path, role);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const json = await response.text();
      assert.doesNotMatch(
        json,
        /token_hash|token_cipher|synthetic-ciphertext|password_hash|auth_version|authorization_url/,
      );
      return JSON.parse(json);
    }

    for (const role of [admin, root]) {
      const completed = await view<RegistrationDetail>(
        registrations + "registrationId=" + complete.id,
        role,
      );
      assert.equal(completed.record.name, activePerson.name);
      assert.equal(completed.record.registrationId, complete.id);
      assert.equal(completed.record.number, complete.number);
      assert.equal(completed.record.id, paid.id);
      assert.equal(completed.record.reference, paid.reference);
      assert.equal(completed.record.status, "SUCCESS");
      assert.equal(completed.record.completed, 1);
      assert.equal(completed.record.paidAt, now);
      assert.deepEqual(
        new Set(completed.matchingAttempts.map((entry) => entry.reference)),
        new Set([pending.reference, retry.reference]),
      );
      assert.ok(
        completed.matchingAttempts.every(
          (entry) =>
            ![otherMode.id, sharedEmail.id, otherRegistrationPayment.id].some(
              (id) => id === entry.id,
            ),
        ),
      );

      const incomplete = await view<RegistrationDetail>(
        registrations + "paymentId=" + retry.id,
        role,
      );
      assert.equal(incomplete.record.status, "SUCCESS");
      assert.equal(incomplete.record.registrationId, null);
      assert.equal(incomplete.record.completed, 0);
      const unpaid = await view<RegistrationDetail>(
        registrations + "paymentId=" + standalone.id,
        role,
      );
      assert.equal(unpaid.record.status, "PENDING");
      assert.equal(unpaid.record.paidAt, null);
      assert.deepEqual(unpaid.matchingAttempts, []);

      const bank = await view<RegistrationDetail>(
        registrations + "paymentId=" + approved.id,
        role,
      );
      assert.equal(bank.record.registrationId, owingReg.id);
      assert.equal(bank.record.externalReference, bankReference);
      assert.equal(bank.record.approvedBy, process.env.SUPER_ADMIN_EMAIL);
      assert.equal(bank.record.approvedAt, now);

      const active = await view<MemberDetail>(members + "id=" + activeId, role);
      assert.equal(active.member.name, activePerson.name);
      assert.equal(active.status, "active");
      assert.equal(active.outstanding, 0);
      assert.equal(active.member.paidUntil, earlyEnd);
      assert.equal(active.registration?.record.registrationId, complete.id);
      assert.deepEqual(active.currentPeriod, {
        start: addDays(date, -2),
        end: currentEnd,
        plan: "monthly",
      });
      assert.ok(
        active.dues.some(
          (entry) => entry.periodStart === addDays(currentEnd, 1),
        ),
      );
      assert.equal(active.dues.length, 2);

      const owing = await view<MemberDetail>(members + "id=" + owingId, role);
      assert.equal(owing.member.email, owingPerson.email);
      assert.equal(owing.member.paidUntil, null);
      assert.equal(owing.outstanding, 2700);
      assert.deepEqual(owing.dues, []);
      assert.equal(owing.registration?.record.externalReference, bankReference);
      const overdue = await view<MemberDetail>(
        members + "id=" + overdueId,
        role,
      );
      assert.equal(overdue.status, "overdue");
      assert.equal(overdue.outstanding, 8500);
      assert.equal(overdue.member.paidUntil, addDays(date, -10));

      for (const path of [
        registrations + "registrationId=" + paid.id,
        registrations + "paymentId=" + complete.id,
        members + "id=" + complete.id,
      ]) {
        assert.equal((await call(path, role)).status, 404);
      }
      assert.equal(
        (await call(registrations + "registrationId=%27", role)).status,
        400,
      );
      assert.equal(
        (
          await call(
            registrations +
              "registrationId=" +
              complete.id +
              "&paymentId=" +
              paid.id,
            role,
          )
        ).status,
        400,
      );
      assert.equal((await call(members + "id=%27", role)).status, 400);
    }

    const previewReference = "BANK-PREVIEW-" + randomUUID();
    const preview = {
      action: "preview",
      csv:
        "name,email,phone,amount,paid_date,reference\nSynthetic Preview,preview@example.invalid,08000000000,5000," +
        date +
        "," +
        previewReference,
    };
    assert.equal(
      (await call("/api/admin/payments/manual", admin, preview)).status,
      403,
    );
    const previewResponse = await call(
      "/api/admin/payments/manual",
      root,
      preview,
    );
    assert.equal(previewResponse.status, 200);
    assert.equal(
      (await previewResponse.json()).entries[0].externalReference,
      previewReference.toUpperCase(),
    );
    assert.equal(
      await db
        .prepare(
          "SELECT payment_id FROM manual_payments WHERE external_reference=?",
        )
        .bind(previewReference)
        .first(),
      null,
    );
  },
);
