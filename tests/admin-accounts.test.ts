import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { database, getPool } from "../server/database";
import { digest, hashPassword } from "../server/security";

const base = process.env.FEDMOGA_APP_TEST_URL;
after(async () => {
  if (base) await getPool().end();
});

test(
  "account deactivation enforces roles, revokes credentials and preserves the ledger",
  { skip: !base },
  async () => {
    assert.match(process.env.DB_NAME || "", /_test$/);
    const db = database();
    const origin = process.env.APP_URL!;
    const now = new Date().toISOString();
    const suffix = randomUUID().slice(0, 8);
    const sample = (name: string) => name + "-" + suffix + "@example.invalid";
    const password = "Synthetic-account-lifecycle-123";
    const endpoint = "/api/admin/accounts";
    async function call(
      path: string,
      method = "GET",
      cookie?: string,
      body?: unknown,
    ) {
      return fetch(base + path, {
        method,
        headers: {
          origin,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    }
    async function signIn(email: string, secret: string, role: string) {
      const result = await call("/api/auth/login", "POST", undefined, {
        email,
        password: secret,
      });
      assert.equal(result.status, 200, await result.clone().text());
      assert.equal((await result.json()).role, role);
      const session = result.headers
        .getSetCookie()
        .find((value) =>
          value.startsWith(
            role === "MEMBER" ? "fedmoga_member_session=" : "fedmoga_session=",
          ),
        );
      assert.ok(session);
      return session.split(";")[0];
    }

    const rootEmail = process.env.SUPER_ADMIN_EMAIL!;
    const root = await signIn(
      rootEmail,
      process.env.SUPER_ADMIN_PASSWORD!,
      "SUPER_ADMIN",
    );
    const rootAccount = await db
      .prepare("SELECT id FROM admins WHERE email=?")
      .bind(rootEmail)
      .first<{ id: string }>();
    assert.ok(rootAccount);
    const deactivate = (
      cookie: string | undefined,
      type: string,
      id: string,
      confirmation: string,
    ) => call(endpoint, "DELETE", cookie, { type, id, confirmation });
    const last = await deactivate(root, "admin", rootAccount.id, rootEmail);
    assert.equal(last.status, 409, await last.clone().text());
    assert.match((await last.json()).error, /last active Super Admin/);

    async function addAdmin(name: string, role: string) {
      const email = sample(name);
      assert.equal(
        (
          await call("/api/admin/users", "POST", root, {
            email,
            password,
            role,
          })
        ).status,
        200,
      );
      const record = await db
        .prepare("SELECT id FROM admins WHERE email=?")
        .bind(email)
        .first<{ id: string }>();
      assert.ok(record);
      return { ...record, email, session: await signIn(email, password, role) };
    }
    async function seedMember(name: string) {
      const email = sample(name),
        id = randomUUID(),
        registrationId = randomUUID(),
        paymentId = randomUUID(),
        duesId = randomUUID();
      const reference = "FEDMOGA-MANUAL-" + randomUUID(),
        externalReference = "BANK-" + randomUUID(),
        duesReference = "FEDMOGA-DUES-" + randomUUID();
      await db
        .prepare(
          `INSERT INTO payments(id,full_name,email,phone,amount,status,created_at,completed,reference,mode,amount_kobo,paid_at)
      VALUES(?,?,?,'08000000000',5000,'SUCCESS',?,1,?,'test',500000,?)`,
        )
        .bind(paymentId, name, email, now, reference, now)
        .run();
      await db
        .prepare(
          "INSERT INTO manual_payments(payment_id,external_reference,approved_by,approved_at) VALUES(?,?,?,?)",
        )
        .bind(paymentId, externalReference, rootEmail, now)
        .run();
      await db
        .prepare(
          "INSERT INTO registrations(id,payment_id,number,answers,created_at) VALUES(?,?,?,?,?)",
        )
        .bind(registrationId, paymentId, "ACCOUNT-" + randomUUID(), "{}", now)
        .run();
      await db
        .prepare(
          `INSERT INTO members(id,registration_id,email,name,phone,mode,password_hash,email_verified_at,created_at)
      VALUES(?,?,?,?,'08000000000','test',?,?,?)`,
        )
        .bind(
          id,
          registrationId,
          email,
          name,
          await hashPassword(password),
          now,
          now,
        )
        .run();
      await db
        .prepare(
          `INSERT INTO dues_payments(id,member_id,reference,plan,amount_kobo,mode,source,status,created_at,paid_at)
      VALUES(?,?,?,'monthly',50000,'test','Manual','SUCCESS',?,?)`,
        )
        .bind(duesId, id, duesReference, now, now)
        .run();
      await db
        .prepare(
          "INSERT INTO audit_logs(id,actor,action,target,created_at) VALUES(?,?,'fixture.prior',?,?)",
        )
        .bind(randomUUID(), rootEmail, id, now)
        .run();
      const token = randomBytes(32).toString("hex");
      await db
        .prepare(
          "INSERT INTO member_tokens(token_hash,member_id,purpose,expires_at) VALUES(?,?,'reset',?)",
        )
        .bind(
          digest(token),
          id,
          new Date(Date.now() + 86_400_000).toISOString(),
        )
        .run();
      return {
        id,
        email,
        registrationId,
        paymentId,
        reference,
        externalReference,
        duesReference,
        token,
        session: await signIn(email, password, "MEMBER"),
      };
    }

    const operator = await addAdmin("lifecycle-operator", "ADMIN");
    const privileged = await addAdmin("lifecycle-privileged", "ADMIN");
    const secondSuper = await addAdmin("lifecycle-super", "SUPER_ADMIN");
    const first = await seedMember("lifecycle-member-one");
    const second = await seedMember("lifecycle-member-two");
    assert.equal(
      (await deactivate(undefined, "member", first.id, first.email)).status,
      401,
    );
    assert.equal(
      (await deactivate(first.session, "member", second.id, second.email))
        .status,
      401,
    );
    assert.equal(
      (
        await deactivate(
          operator.session,
          "admin",
          secondSuper.id,
          secondSuper.email,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await deactivate(
          operator.session,
          "admin",
          privileged.id,
          privileged.email,
        )
      ).status,
      403,
    );
    assert.match(
      (
        await (
          await deactivate(
            operator.session,
            "admin",
            operator.id,
            operator.email,
          )
        ).json()
      ).error,
      /own account/,
    );
    const self = await deactivate(root, "admin", rootAccount.id, rootEmail);
    assert.equal(self.status, 403);
    assert.match((await self.json()).error, /own account/);
    assert.equal(
      (await deactivate(operator.session, "member", first.id, second.email))
        .status,
      400,
    );
    assert.equal(
      (
        await call("/api/admin/members/action", "POST", root, {
          id: first.id,
          action: "enabled",
          enabled: false,
        })
      ).status,
      409,
    );

    const deactivated = await deactivate(
      operator.session,
      "member",
      first.id,
      first.email,
    );
    assert.equal(deactivated.status, 200, await deactivated.clone().text());
    assert.equal(
      (await deactivate(root, "member", second.id, second.email)).status,
      200,
    );
    assert.equal(
      (await call("/api/member/state", "GET", first.session)).status,
      401,
    );
    assert.equal(
      (await call("/api/member/state", "GET", second.session)).status,
      401,
    );
    const sessions = await db
      .prepare("SELECT COUNT(*) AS n FROM member_sessions WHERE member_id=?")
      .bind(first.id)
      .first<{ n: number }>();
    assert.equal(sessions?.n, 0);
    const token = await db
      .prepare("SELECT used_at FROM member_tokens WHERE token_hash=?")
      .bind(digest(first.token))
      .first<{ used_at: string | null }>();
    assert.ok(token?.used_at);
    const memberRow = await db
      .prepare(
        "SELECT enabled,password_hash,auth_version FROM members WHERE id=?",
      )
      .bind(first.id)
      .first<{
        enabled: number;
        password_hash: string | null;
        auth_version: number;
      }>();
    assert.deepEqual(memberRow, {
      enabled: 0,
      password_hash: null,
      auth_version: 2,
    });

    const detail = await call(
      "/api/admin/members/detail?id=" + first.id,
      "GET",
      operator.session,
    );
    assert.equal(detail.status, 200);
    const history = await detail.json();
    assert.equal(
      history.registration.record.registrationId,
      first.registrationId,
    );
    assert.equal(history.registration.record.id, first.paymentId);
    assert.equal(history.registration.record.reference, first.reference);
    assert.equal(
      history.registration.record.externalReference,
      first.externalReference,
    );
    assert.equal(history.dues[0].reference, first.duesReference);
    assert.equal(history.amountPaid, 500);
    assert.ok(
      await db
        .prepare(
          "SELECT id FROM audit_logs WHERE action='fixture.prior' AND target=?",
        )
        .bind(first.id)
        .first(),
    );
    assert.equal(
      (
        await call("/api/admin/members/action", "POST", operator.session, {
          id: first.id,
          action: "activation",
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await call("/api/admin/members/action", "POST", root, {
          id: first.id,
          action: "enabled",
          enabled: true,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await call("/api/auth/login", "POST", undefined, {
          email: first.email,
          password,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await call("/api/member/account/complete", "POST", undefined, {
          token: first.token,
          password,
        })
      ).status,
      403,
    );
    assert.equal(
      (await call("/api/member/state", "GET", first.session)).status,
      401,
    );

    assert.equal(
      (
        await call("/api/admin/users", "PATCH", root, {
          id: privileged.id,
          role: "ADMIN",
          active: false,
        })
      ).status,
      409,
    );
    assert.equal(
      (await deactivate(root, "admin", privileged.id, privileged.email)).status,
      200,
    );
    assert.equal(
      (await call("/api/admin/state", "GET", privileged.session)).status,
      401,
    );
    assert.equal(
      (
        await call("/api/admin/users", "PATCH", root, {
          id: privileged.id,
          role: "ADMIN",
          active: true,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await call("/api/admin/users", "PATCH", root, {
          id: privileged.id,
          role: "ADMIN",
          active: true,
          password: "Fresh-synthetic-password-123",
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await call("/api/auth/login", "POST", undefined, {
          email: privileged.email,
          password,
        })
      ).status,
      401,
    );
    assert.equal(
      (await deactivate(root, "admin", secondSuper.id, secondSuper.email))
        .status,
      200,
    );
    assert.equal(
      (await call("/api/admin/state", "GET", secondSuper.session)).status,
      401,
    );

    const { results: audit } = await db
      .prepare(
        "SELECT actor,action,target FROM audit_logs WHERE action LIKE 'account.deactivation.%' AND target IN (?,?,?)",
      )
      .bind(
        "member:" + first.id,
        "member:" + second.id,
        "admin:" + privileged.id,
      )
      .all<{ actor: string; action: string; target: string }>();
    assert.ok(
      audit.some(
        (e) =>
          e.actor === operator.email &&
          e.action.endsWith(".succeeded") &&
          e.target === "member:" + first.id,
      ),
    );
    assert.ok(
      audit.some(
        (e) =>
          e.actor === operator.email &&
          e.action.endsWith(".denied") &&
          e.target === "admin:" + privileged.id,
      ),
    );
    assert.ok(
      audit.some(
        (e) =>
          e.actor === rootEmail &&
          e.action.endsWith(".succeeded") &&
          e.target === "member:" + second.id,
      ),
    );
  },
);
