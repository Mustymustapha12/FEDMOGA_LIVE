import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import nodemailer from "nodemailer";
import { database, getPool } from "../server/database";
import { Member } from "../server/members";
import { digest, hashPassword } from "../server/security";
import { decryptToken, putSetting, encryptSecret } from "../app/lib";
import { initializeDues, verifyDues, finalizeDues } from "../server/dues";
import { periodEnd, today, renewalPeriod } from "../server/calendar";
import { scheduleDuesReminders } from "../server/reminders";
import { brandedMail, enqueueMail, processMailJobs } from "../server/mail-jobs";
import { POST as webhook } from "../app/api/paystack/webhook/route";
const base = process.env.FEDMOGA_APP_TEST_URL;
after(async () => {
  if (base) await getPool().end();
});
test(
  "V2: migration, activation, member isolation, renewals, manual dues, receipts, reminders and session revocation",
  { skip: !base },
  async () => {
    assert.match(process.env.DB_NAME || "", /_test$/);
    const db = database(),
      origin = process.env.APP_URL!,
      realFetch = globalThis.fetch;
    const call = (path: string, body?: unknown, cookie = "") =>
      realFetch(base + path, {
        method: body ? "POST" : "GET",
        headers: { origin, "content-type": "application/json", cookie },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const rootRes = await call("/api/auth/login", {
      email: process.env.SUPER_ADMIN_EMAIL,
      password: process.env.SUPER_ADMIN_PASSWORD,
    });
    assert.equal(rootRes.status, 200);
    const root = rootRes.headers.get("set-cookie")!.split(";")[0];
    assert.equal((await call("/api/jobs/run", {})).status, 401);
    const email = "v2-member@example.com";
    const seed = async (memberEmail: string) => {
      const payment = crypto.randomUUID(),
        registration = crypto.randomUUID();
      await db
        .prepare(
          "INSERT INTO payments(id,full_name,email,phone,amount,status,created_at,completed,reference,mode,amount_kobo) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        )
        .bind(
          payment,
          "V2 Member",
          memberEmail,
          "08012345678",
          5000,
          "SUCCESS",
          new Date().toISOString(),
          1,
          "FEDMOGA-" + crypto.randomUUID(),
          "test",
          500000,
        )
        .run();
      await db
        .prepare(
          "INSERT INTO registrations(id,payment_id,number,answers,created_at) VALUES(?,?,?,?,?)",
        )
        .bind(
          registration,
          payment,
          "FEDMOGA-TEST-" + crypto.randomUUID(),
          "{}",
          new Date().toISOString(),
        )
        .run();
      return registration;
    };
    await seed(email);
    await seed(email);
    await seed("other-v2@example.com");
    assert.equal((await call("/api/admin/members/migrate", {})).status, 401);
    const migration = await call("/api/admin/members/migrate", {}, root);
    assert.equal(migration.status, 200);
    assert.ok((await migration.json()).duplicates >= 1);
    const m = await db
      .prepare("SELECT * FROM members WHERE email=? AND mode='test'")
      .bind(email)
      .first<Member>();
    assert.ok(m);
    assert.equal(m.password_hash, null);
    const job = await db
      .prepare(
        "SELECT payload_cipher FROM email_jobs WHERE member_id=? ORDER BY created_at DESC LIMIT 1",
      )
      .bind(m.id)
      .first<{ payload_cipher: string }>();
    assert.ok(job);
    const mail = JSON.parse(await decryptToken(job.payload_cipher));
    assert.match(mail.html, /FEDMOGA/);
    const token = mail.text.match(/account=([a-f0-9]{64})/)[1];
    const password = "Member-password-12345";
    assert.equal(
      (await call("/api/member/login", { email, password })).status,
      401,
    );
    assert.equal(
      (await call("/api/member/account/complete", { token, password: "weak" }))
        .status,
      400,
    );
    assert.equal(
      (await call("/api/member/account/complete", { token, password })).status,
      200,
    );
    assert.equal(
      (await call("/api/member/account/complete", { token, password })).status,
      403,
    );
    const login = await call("/api/auth/login", { email, password });
    assert.equal(login.status, 200);
    assert.deepEqual(await login.json(), {
      ok: true,
      role: "MEMBER",
      redirect: "/member",
    });
    const memberCookie = login.headers.get("set-cookie")!.split(";")[0];
    assert.match(login.headers.get("set-cookie")!, /HttpOnly/);
    const roleState = await (
      await call("/api/auth/session", undefined, memberCookie)
    ).json();
    assert.equal(roleState.role, "MEMBER");
    assert.equal(roleState.redirect, "/member");
    const memberState = await (
      await call("/api/member/state", undefined, memberCookie)
    ).json();
    assert.equal(memberState.member.email, email);
    assert.equal("password_hash" in memberState.member, false);
    assert.equal(
      (await call("/api/admin/members/state", undefined, memberCookie)).status,
      401,
    );
    const duesSettings = "/api/admin/members/settings";
    await putSetting("dues_collection_start", "");
    assert.equal(
      (await call("/api/dues/initialize", { plan: "monthly" }, memberCookie))
        .status,
      409,
    );
    assert.equal(
      (await call(duesSettings, { collecting: true }, memberCookie)).status,
      401,
    );
    const paused = await (
      await call("/api/member/state", undefined, memberCookie)
    ).json();
    assert.equal(paused.config.collecting, false);
    assert.equal(paused.member.status, "active");
    assert.equal(
      (await call(duesSettings, { collecting: true }, root)).status,
      200,
    );
    const started = await (
      await call("/api/member/state", undefined, memberCookie)
    ).json();
    assert.equal(started.config.startsOn, today());
    assert.equal(started.member.status, "overdue");
    await putSetting("dues_collection_start", "2000-01-01");
    assert.equal((await call("/api/member/badge")).status, 401);
    const badge = await call("/api/member/badge", undefined, memberCookie);
    assert.equal(badge.status, 200);
    assert.equal(badge.headers.get("content-type"), "application/pdf");
    assert.match(
      Buffer.from(await badge.arrayBuffer()).toString("ascii", 0, 8),
      /^%PDF-/,
    );
    const verification = await (await call("/verify-badge/" + m.id)).text();
    assert.match(verification, /V2 Member/);
    assert.doesNotMatch(verification, /v2-member@example.com/);
    assert.equal(
      (await call("/api/member/badge", {}, memberCookie)).status,
      200,
    );
    const profile = "/api/member/profile";
    assert.equal((await call(profile)).status, 401);
    assert.equal(
      (
        await call(
          profile,
          {
            action: "update",
            answers: { address: "Synthetic updated address" },
          },
          memberCookie,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await call(
          profile,
          { action: "update", answers: { email: "replace@example.invalid" } },
          memberCookie,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await call(
          profile,
          {
            action: "add-contact",
            kind: "email",
            value: "added-v2@example.invalid",
          },
          memberCookie,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await call(
          profile,
          { action: "add-contact", kind: "phone", value: "+234 801 234 5666" },
          memberCookie,
        )
      ).status,
      200,
    );
    const profileResult = await (
      await call(profile, undefined, memberCookie)
    ).json();
    assert.equal(profileResult.answers.address, "Synthetic updated address");
    assert.equal(profileResult.contacts.length, 2);
    const adminBadge =
      "/api/admin/registrations/badge?registrationId=" + m.registration_id;
    assert.equal((await call(adminBadge, undefined, memberCookie)).status, 401);
    assert.equal(
      (await call(adminBadge, undefined, root)).headers.get("content-type"),
      "application/pdf",
    );
    const analysis = "/api/admin/email/analysis";
    assert.equal((await call(analysis, undefined, memberCookie)).status, 401);
    const analysisResult = await call(analysis, undefined, root);
    assert.equal(analysisResult.status, 200);
    const analysisBody = await analysisResult.json();
    assert.ok(analysisBody.rows.length);
    assert.ok(!JSON.stringify(analysisBody).includes("payload_cipher"));
    const bulkBadges = "/api/admin/members/badge/bulk";
    assert.equal(
      (await call(bulkBadges, { action: "preview" }, memberCookie)).status,
      401,
    );
    assert.equal(
      (await call(bulkBadges, { action: "confirm", confirmed: true }, root))
        .status,
      400,
    );
    const previewResponse = await call(bulkBadges, { action: "preview" }, root);
    assert.equal(
      previewResponse.status,
      200,
      await previewResponse.clone().text(),
    );
    const preview = await previewResponse.json();
    assert.ok(
      preview.recipients.some(
        (recipient: { id: string }) => recipient.id === m.id,
      ),
    );
    assert.ok(preview.recipients.length <= 50);
    const confirmation = {
      action: "confirm",
      confirmed: true,
      token: preview.token,
    };
    const firstBatch = await call(bulkBadges, confirmation, root);
    assert.equal(firstBatch.status, 200, await firstBatch.clone().text());
    assert.equal((await firstBatch.json()).queued, preview.recipients.length);
    assert.equal(
      (await (await call(bulkBadges, confirmation, root)).json()).queued,
      0,
    );
    const nextPreview = await (
      await call(bulkBadges, { action: "preview" }, root)
    ).json();
    assert.ok(
      nextPreview.recipients.every(
        (recipient: { id: string }) => recipient.id !== m.id,
      ),
    );
    const pendingId = crypto.randomUUID();
    await db
      .prepare(
        "INSERT INTO payments(id,full_name,email,phone,amount,status,created_at,completed,reference,mode,amount_kobo) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      )
      .bind(
        pendingId,
        "Pending <Member>",
        "pending-v2@example.com",
        "08098765432",
        5000,
        "PENDING",
        new Date().toISOString(),
        0,
        "PENDING-" + pendingId,
        "test",
        500000,
      )
      .run();
    assert.equal(
      (
        await call(
          "/api/admin/payments/remind",
          { id: pendingId },
          memberCookie,
        )
      ).status,
      401,
    );
    const checkoutReminder = await call(
      "/api/admin/payments/remind",
      { id: pendingId },
      root,
    );
    assert.ok(
      [200, 503].includes(checkoutReminder.status),
      await checkoutReminder.clone().text(),
    );
    const pendingJob = await db
      .prepare(
        "SELECT payload_cipher,status,attempts FROM email_jobs WHERE payment_id=?",
      )
      .bind(pendingId)
      .first<{ payload_cipher: string; status: string; attempts: number }>();
    assert.ok(pendingJob);
    assert.equal(pendingJob.attempts, 1);
    assert.ok(
      checkoutReminder.ok
        ? pendingJob.status === "SENT"
        : ["FAILED", "UNCERTAIN"].includes(pendingJob.status),
    );
    const pendingMail = JSON.parse(
      await decryptToken(pendingJob.payload_cipher),
    );
    assert.equal(pendingMail.to, "pending-v2@example.com");
    assert.match(pendingMail.html, /Pending &lt;Member&gt;/);
    assert.match(pendingMail.text, /\/api\/paystack\/resume\?token=/);
    const resumeUrl = pendingMail.text.match(
      /https?:\/\/[^\s]+\/api\/paystack\/resume\?token=[^\s]+/,
    )?.[0];
    assert.ok(resumeUrl);
    assert.ok(pendingMail.html.includes(resumeUrl));
    assert.match(pendingMail.html, /copy this address into your browser/);
    const resumeResult = await realFetch(
      base + new URL(resumeUrl).pathname + new URL(resumeUrl).search,
      { redirect: "manual" },
    );
    assert.equal(resumeResult.status, 303);
    assert.equal(
      resumeResult.headers.get("location"),
      origin + "/?payment=verification-pending",
    );
    const badReminder = await realFetch(
      base + "/api/paystack/resume?token=invalid",
      { redirect: "manual" },
    );
    assert.equal(badReminder.status, 303);
    assert.equal(
      badReminder.headers.get("location"),
      origin + "/?payment=reminder-expired",
    );
    const pendingState = await (
      await call("/api/admin/members/state", undefined, root)
    ).json();
    const payer = pendingState.pending.find(
      (entry: { id: string }) => entry.id === pendingId,
    );
    assert.equal(payer.email, "pending-v2@example.com");
    assert.equal(payer.phone, "08098765432");
    const other = await db
      .prepare("SELECT id FROM members WHERE email='other-v2@example.com'")
      .first<{ id: string }>();
    assert.ok(other);
    assert.equal(
      (await call("/api/dues/verify", { reference: "not-owned" }, memberCookie))
        .status,
      404,
    );
    assert.equal(
      (
        await call(
          "/api/admin/members/settings",
          { monthly: 1000, quarterly: 2800, annually: 10000, graceDays: 30 },
          root,
        )
      ).status,
      200,
    );
    await putSetting(
      "paystack_test_secret",
      await encryptSecret("sk_test_v2test123456789"),
    );
    await putSetting("paystack_mode", "test");
    let reference = "",
      amount = 100000,
      mismatch: Record<string, unknown> = {};
    globalThis.fetch = async (input, options) => {
      const url = String(input);
      if (url.endsWith("/initialize")) {
        const body = JSON.parse(String(options?.body));
        reference = body.reference;
        amount = body.amount;
        assert.equal(body.callback_url, origin + "/api/dues/callback");
        return Response.json({
          status: true,
          data: { authorization_url: "https://checkout.paystack.com/v2test" },
        });
      }
      return Response.json({
        status: true,
        data: {
          reference,
          amount: amount + 10000,
          currency: "NGN",
          domain: "test",
          status: "success",
          customer: { email },
          ...mismatch,
        },
      });
    };
    try {
      const fresh = await db
        .prepare("SELECT * FROM members WHERE id=?")
        .bind(m.id)
        .first<Member>();
      assert.ok(fresh);
      const init = await initializeDues(fresh, "monthly");
      assert.equal(init.reference, reference);
      for (const invalid of [
        { amount: 1 },
        { customer: { email: "attacker@example.com" } },
        { domain: "live" },
        { currency: "USD" },
      ]) {
        mismatch = invalid;
        await assert.rejects(verifyDues(reference));
      }
      mismatch = {};
      const [a, b] = await Promise.all([
        verifyDues(reference),
        verifyDues(reference),
      ]);
      assert.equal(a.period_end, b.period_end);
      assert.equal(a.period_end, periodEnd(today(), "monthly"));
      const one = await db
        .prepare("SELECT COUNT(*) as total FROM email_jobs WHERE dedupe_key=?")
        .bind("dues-receipt:" + a.id)
        .first<{ total: number }>();
      assert.equal(one?.total, 1);
      const event = JSON.stringify({
          event: "charge.success",
          data: { reference },
        }),
        key = "sk_test_v2test123456789";
      const hook = (signature: string) =>
        new Request(origin + "/api/paystack/webhook", {
          method: "POST",
          headers: { "x-paystack-signature": signature },
          body: event,
        });
      assert.equal((await webhook(hook("0".repeat(128)))).status, 401);
      assert.equal(
        (
          await webhook(
            hook(createHmac("sha512", key).update(event).digest("hex")),
          )
        ).status,
        200,
      );
      const after = await db
        .prepare("SELECT paid_until FROM members WHERE id=?")
        .bind(m.id)
        .first<{ paid_until: string }>();
      assert.equal(after?.paid_until, a.period_end);
      await initializeDues(fresh, "monthly");
      const early = await verifyDues(reference);
      assert.equal(
        early.period_end,
        renewalPeriod(a.period_end!, "monthly").end,
      );
    } finally {
      globalThis.fetch = realFetch;
    }
    const manual = {
      memberId: m.id,
      plan: "quarterly",
      amount: "2800",
      paidDate: today(),
      reference: "V2-BANK-001",
      confirmed: true,
    };
    assert.equal(
      (
        await call(
          "/api/admin/dues/manual",
          { ...manual, confirmed: false },
          root,
        )
      ).status,
      400,
    );
    assert.equal(
      (await call("/api/admin/dues/manual", manual, root)).status,
      200,
    );
    assert.equal(
      (await call("/api/admin/dues/manual", manual, root)).status,
      409,
    );
    const state = await (
      await call("/api/member/state", undefined, memberCookie)
    ).json();
    assert.equal(state.member.status, "active");
    assert.equal(state.payments.length, 3);
    assert.ok(state.payments.every((p: any) => p.status === "SUCCESS"));
    const adminState = await (
      await call("/api/admin/members/state", undefined, root)
    ).json();
    assert.ok(adminState.report.collections >= 4800);
    assert.ok(adminState.duesReceipts.bankKobo >= 280000);
    assert.ok(adminState.duesReceipts.onlineKobo >= 200000);
    assert.equal(
      (adminState.duesReceipts.bankKobo + adminState.duesReceipts.onlineKobo) /
        100,
      adminState.report.collections,
    );
    assert.ok(adminState.report.outstanding > 0);
    await db
      .prepare("UPDATE members SET paid_until='2026-10-31' WHERE id=?")
      .bind(m.id)
      .run();
    await scheduleDuesReminders("2026-11-01");
    await scheduleDuesReminders("2026-11-01");
    const reminder = await db
      .prepare("SELECT COUNT(*) as total FROM email_jobs WHERE dedupe_key=?")
      .bind(`dues-reminder-v2:${m.id}:2026-11-01`)
      .first<{ total: number }>();
    assert.equal(reminder?.total, 1);
    const oldTransport = nodemailer.createTransport;
    let sent = 0;
    for (const name of ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"])
      process.env[name] = "test@example.com";
    nodemailer.createTransport = (() => ({
      sendMail: async (options: any) => {
        if (options.subject === "Your FEDMOGA membership badge") {
          const pdf = options.attachments.find(
            (file: { filename: string }) =>
              file.filename === "FEDMOGA-membership-badge.pdf",
          );
          assert.match(pdf.content.toString("ascii", 0, 8), /^%PDF-/);
        }
        sent++;
        assert.ok(options.html.includes("FEDMOGA"));
        return { accepted: [options.to], rejected: [] };
      },
      close: () => {},
    })) as unknown as typeof nodemailer.createTransport;
    try {
      assert.equal(
        (await processMailJobs(1, { key: "member-badge:bulk:" + m.id })).sent,
        1,
      );
      await processMailJobs(10);
      assert.ok(sent > 0);
    } finally {
      nodemailer.createTransport = oldTransport;
    }
    await call("/api/member/account/request", { email });
    const expiredJob = await db
      .prepare(
        "SELECT payload_cipher FROM email_jobs WHERE member_id=? ORDER BY created_at DESC LIMIT 1",
      )
      .bind(m.id)
      .first<{ payload_cipher: string }>();
    const expiredToken = JSON.parse(
      await decryptToken(expiredJob!.payload_cipher),
    ).text.match(/account=([a-f0-9]{64})/)[1];
    await db
      .prepare(
        "UPDATE member_tokens SET expires_at='2000-01-01T00:00:00.000Z' WHERE token_hash=?",
      )
      .bind(digest(expiredToken))
      .run();
    assert.equal(
      (
        await call("/api/member/account/complete", {
          token: expiredToken,
          password: "Expired-password-123",
        })
      ).status,
      403,
    );
    assert.equal(
      (await call("/api/member/account/request", { email })).status,
      200,
    );
    const resetJob = await db
      .prepare(
        "SELECT payload_cipher FROM email_jobs WHERE member_id=? ORDER BY created_at DESC LIMIT 1",
      )
      .bind(m.id)
      .first<{ payload_cipher: string }>();
    const resetMail = JSON.parse(await decryptToken(resetJob!.payload_cipher));
    const resetToken = resetMail.text.match(/account=([a-f0-9]{64})/)[1];
    assert.equal(
      (
        await call("/api/member/account/complete", {
          token: resetToken,
          password: "New-member-password-123",
        })
      ).status,
      200,
    );
    assert.equal(
      (await call("/api/member/state", undefined, memberCookie)).status,
      401,
    );
    assert.equal(
      (
        await call("/api/member/account/request", {
          email: "nobody@example.com",
        })
      ).status,
      200,
    );
    // Changing roles replaces the previous session rather than keeping admin access.
    const switchToMember = await call(
      "/api/auth/login",
      { email, password: "New-member-password-123", role: "SUPER_ADMIN" },
      root,
    );
    assert.equal(switchToMember.status, 200);
    assert.equal((await switchToMember.json()).role, "MEMBER");
    const switchedCookie = switchToMember.headers
      .getSetCookie()
      .find((c) => c.startsWith("fedmoga_member_session="))!
      .split(";")[0];
    assert.equal((await call("/api/admin/state", undefined, root)).status, 401);
    assert.equal(
      (await call("/api/member/state", undefined, switchedCookie)).status,
      200,
    );
    await db
      .prepare("UPDATE member_sessions SET expires_at=? WHERE token_hash=?")
      .bind("2000-01-01T00:00:00.000Z", digest(switchedCookie.split("=")[1]))
      .run();
    assert.deepEqual(
      await (await call("/api/auth/session", undefined, switchedCookie)).json(),
      { authenticated: false },
    );
    assert.equal(
      (await call("/api/member/state", undefined, switchedCookie)).status,
      401,
    );
    const replacement = await call("/api/member/login", {
      email,
      password: "New-member-password-123",
    });
    assert.equal(replacement.status, 200);
    const replacementCookie = replacement.headers
      .get("set-cookie")!
      .split(";")[0];
    assert.equal(
      (await call("/api/member/state", undefined, replacementCookie)).status,
      200,
    );
    const switchToAdmin = await call(
      "/api/auth/login",
      {
        email: process.env.SUPER_ADMIN_EMAIL,
        password: process.env.SUPER_ADMIN_PASSWORD,
      },
      replacementCookie,
    );
    assert.equal(switchToAdmin.status, 200);
    assert.equal((await switchToAdmin.json()).role, "SUPER_ADMIN");
    assert.equal(
      (await call("/api/member/state", undefined, replacementCookie)).status,
      401,
    );
    const operatorEmail =
      "password-admin-" + crypto.randomUUID() + "@example.invalid";
    const operatorPassword = "Synthetic-operator-password-123";
    await db
      .prepare(
        "INSERT INTO admins(id,email,role,password_hash,active,created_at) VALUES(?,?,'ADMIN',?,1,?)",
      )
      .bind(
        crypto.randomUUID(),
        operatorEmail,
        await hashPassword(operatorPassword),
        new Date().toISOString(),
      )
      .run();
    const operator = await call("/api/auth/login", {
      email: operatorEmail,
      password: operatorPassword,
    });
    assert.equal(operator.status, 200);
    const operatorCookie = operator.headers.get("set-cookie")!.split(";")[0];
    const memberLogin = await call("/api/member/login", {
      email,
      password: "New-member-password-123",
    });
    assert.equal(memberLogin.status, 200);
    const liveMemberCookie = memberLogin.headers
      .get("set-cookie")!
      .split(";")[0];
    const action = "/api/admin/members/action";
    const reset = {
      action: "reset-password",
      id: m.id,
      password: "Admin-set-member-password-123",
      confirmation: email,
    };
    assert.equal((await call(action, reset, liveMemberCookie)).status, 401);
    assert.equal(
      (
        await call(
          action,
          { ...reset, confirmation: "other@example.invalid" },
          operatorCookie,
        )
      ).status,
      400,
    );
    assert.equal((await call(action, reset, operatorCookie)).status, 200);
    assert.equal(
      (await call("/api/member/state", undefined, liveMemberCookie)).status,
      401,
    );
    assert.equal(
      (
        await call("/api/member/login", {
          email,
          password: "New-member-password-123",
        })
      ).status,
      401,
    );
    assert.equal(
      (await call("/api/member/login", { email, password: reset.password }))
        .status,
      200,
    );
    const superCookie = switchToAdmin.headers
      .getSetCookie()
      .find((value) => value.startsWith("fedmoga_session="))!
      .split(";")[0];
    assert.equal(
      (
        await call(
          action,
          { ...reset, password: "Super-admin-set-member-456" },
          superCookie,
        )
      ).status,
      200,
    );
    const unverified = await db
      .prepare(
        "SELECT id,email_verified_at FROM members WHERE email=? AND mode='test'",
      )
      .bind("other-v2@example.com")
      .first<{ id: string; email_verified_at: string | null }>();
    assert.ok(unverified);
    assert.equal(unverified.email_verified_at, null);
    const activation = { action: "send-activation", id: unverified.id };
    assert.equal(
      (await call(action, activation, liveMemberCookie)).status,
      401,
    );
    assert.equal(
      (await call(action, { ...activation, id: m.id }, operatorCookie)).status,
      409,
    );
    const activationStart = await call(action, activation, operatorCookie);
    assert.ok(
      [200, 503].includes(activationStart.status),
      await activationStart.clone().text(),
    );
    const activationJob = await db
      .prepare(
        "SELECT j.status,j.attempts,j.payload_cipher FROM email_jobs j JOIN member_tokens t ON j.dedupe_key=CONCAT('activation:',t.token_hash) WHERE t.member_id=? AND t.used_at IS NULL",
      )
      .bind(unverified.id)
      .first<{ status: string; attempts: number; payload_cipher: string }>();
    assert.ok(activationJob);
    assert.equal(activationJob.attempts, 1);
    assert.ok(
      activationStart.ok
        ? activationJob.status === "SENT"
        : ["FAILED", "UNCERTAIN"].includes(activationJob.status),
    );
    const activationMail = JSON.parse(
      await decryptToken(activationJob.payload_cipher),
    );
    const activationToken = activationMail.text.match(
      /account=([a-f0-9]{64})/,
    )[1];
    assert.equal(
      (
        await call("/api/member/account/complete", {
          token: activationToken,
          password: "New-activation-password-456",
        })
      ).status,
      200,
    );
    const activated = await db
      .prepare("SELECT email_verified_at FROM members WHERE id=?")
      .bind(unverified.id)
      .first<{ email_verified_at: string | null }>();
    assert.ok(activated?.email_verified_at);
    const futureKey = "admin-send-now-test:" + crypto.randomUUID();
    await enqueueMail(
      futureKey,
      brandedMail(
        "synthetic-queue@example.invalid",
        "Synthetic queue",
        "Synthetic queue",
        ["Test only"],
      ),
    );
    await db
      .prepare(
        "UPDATE email_jobs SET created_at=?,available_at=? WHERE dedupe_key=?",
      )
      .bind("1990-01-01T00:00:00.000Z", "2999-01-01T00:00:00.000Z", futureKey)
      .run();
    assert.equal(
      (await call("/api/admin/email/process", {}, operatorCookie)).status,
      200,
    );
    const attempted = await db
      .prepare("SELECT attempts,status FROM email_jobs WHERE dedupe_key=?")
      .bind(futureKey)
      .first<{ attempts: number; status: string }>();
    assert.equal(attempted?.attempts, 1);
    assert.ok(
      ["SENT", "FAILED", "UNCERTAIN"].includes(attempted?.status || ""),
    );
    const bulkReminder = "/api/admin/payments/bulk-remind";
    const selection = { ids: [pendingId, m.id], confirmed: true };
    assert.equal(
      (await call(bulkReminder, selection, operatorCookie)).status,
      403,
    );
    assert.equal(
      (
        await call(
          bulkReminder,
          { ...selection, confirmed: false },
          superCookie,
        )
      ).status,
      400,
    );
    const bulkResult = await call(bulkReminder, selection, superCookie);
    assert.equal(bulkResult.status, 200, await bulkResult.clone().text());
    assert.deepEqual(await bulkResult.json(), { queued: 1, skipped: 1 });
    assert.deepEqual(
      await (await call(bulkReminder, selection, superCookie)).json(),
      { queued: 0, skipped: 2 },
    );
    const archiveEndpoint = "/api/admin/recycle-bin";
    const archiveResponse = await call(
      archiveEndpoint,
      { action: "archive", kind: "payment", id: pendingId, confirmed: true },
      superCookie,
    );
    assert.equal(
      archiveResponse.status,
      200,
      await archiveResponse.clone().text(),
    );
    const archive = await archiveResponse.json();
    const archivedSearch = await call(
      archiveEndpoint + "?q=pending-v2%40example.com&kind=payment",
      undefined,
      superCookie,
    );
    assert.equal(
      archivedSearch.status,
      200,
      await archivedSearch.clone().text(),
    );
    const archiveList = await archivedSearch.json();
    assert.equal(archiveList.total, 1);
    assert.equal(archiveList.rows[0].id, archive.id);
    const details = await (
      await call(archiveEndpoint + "?id=" + archive.id, undefined, superCookie)
    ).json();
    assert.equal(details.records[0].details.email, "pending-v2@example.com");
    assert.ok(!("token_hash" in details.records[0].details));
    assert.equal(
      (await call(adminBadge, undefined, operatorCookie)).status,
      200,
    );
    const archivedMember = await call(
      archiveEndpoint,
      { action: "archive", kind: "member", id: m.id, confirmed: true },
      superCookie,
    );
    assert.equal(
      archivedMember.status,
      200,
      await archivedMember.clone().text(),
    );
    const archivedAccount = await archivedMember.json();
    const registration = await db
      .prepare(
        "SELECT number,payment_id AS paymentId FROM registrations WHERE id=?",
      )
      .bind(m.registration_id)
      .first<{ number: string; paymentId: string }>();
    assert.ok(registration);
    const erase = {
      action: "erase-member",
      id: archivedAccount.id,
      confirmation: registration.number,
      confirmed: true,
    };
    assert.equal(
      (await call(archiveEndpoint, erase, operatorCookie)).status,
      403,
    );
    assert.equal(
      (
        await call(
          archiveEndpoint,
          { ...erase, confirmation: "incorrect" },
          superCookie,
        )
      ).status,
      400,
    );
    const erased = await call(archiveEndpoint, erase, superCookie);
    assert.equal(erased.status, 200, await erased.clone().text());
    assert.equal(
      (
        await call(
          archiveEndpoint + "?id=" + archivedAccount.id,
          undefined,
          superCookie,
        )
      ).status,
      404,
    );
    assert.equal((await call(adminBadge, undefined, superCookie)).status, 404);
    assert.equal(
      (
        await db
          .prepare("SELECT answers FROM registrations WHERE id=?")
          .bind(m.registration_id)
          .first<{ answers: string }>()
      )?.answers,
      "{}",
    );
    assert.equal(
      await db
        .prepare("SELECT value FROM member_contacts WHERE member_id=?")
        .bind(m.id)
        .first(),
      null,
    );
    const archivedAmounts = await db
      .prepare(
        "SELECT registration_kobo,dues_kobo FROM member_erasures WHERE member_id=?",
      )
      .bind(m.id)
      .first<{ registration_kobo: number; dues_kobo: number }>();
    assert.equal(Number(archivedAmounts?.registration_kobo), 500000);
    assert.ok(Number(archivedAmounts?.dues_kobo) > 0);
    const preservedPayment = await db
      .prepare("SELECT email,status,amount_kobo FROM payments WHERE id=?")
      .bind(registration.paymentId)
      .first<{ email: string; status: string; amount_kobo: number }>();
    assert.notEqual(preservedPayment?.email, email);
    assert.equal(preservedPayment?.status, "SUCCESS");
    assert.equal(Number(preservedPayment?.amount_kobo), 500000);
    for (const path of ["/", "/login"]) {
      const html = await (await call(path)).text();
      assert.doesNotMatch(html, /<aside\b/);
      assert.match(html, /public-navigation/);
    }
  },
);
