import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { database, getPool } from "../server/database";
import { hashPassword } from "../server/security";
import { enqueueMail, brandedMail } from "../server/mail-jobs";
import { effectiveSmtp, smtpCandidate } from "../server/smtp-settings";

const base = process.env.FEDMOGA_APP_TEST_URL;
const capturePath = process.env.FEDMOGA_SMTP_TEST_CAPTURE_PATH;
const secret = process.env.FEDMOGA_SMTP_TEST_PASSWORD;
const enabled = !!base && !!capturePath && !!secret;
after(async () => {
  if (enabled) await getPool().end();
});

test(
  "Super Admin SMTP settings verify over TLS, encrypt credentials and drive existing mail jobs",
  { skip: !enabled },
  async () => {
    assert.match(process.env.DB_NAME || "", /_test$/);
    assert.equal(process.env.FEDMOGA_SMTP_ALLOWED_ENDPOINTS, "127.0.0.1:3465");
    const db = database();
    const origin = process.env.APP_URL!;
    const originPassword = "Synthetic-smtp-operator-password-123";
    const suffix = randomUUID().slice(0, 8);
    const username = "smtp-fixture@example.invalid";
    const recipient = "capture-" + suffix + "@example.invalid";
    const endpoint = "/api/admin/email/smtp";

    function call(path: string, cookie?: string, body?: unknown) {
      return fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    }
    async function admin(role: string) {
      const email = role.toLowerCase() + "-smtp-" + suffix + "@example.invalid";
      await db
        .prepare(
          "INSERT INTO admins(id,email,password_hash,role,active,created_at) VALUES(?,?,?,?,1,?)",
        )
        .bind(
          randomUUID(),
          email,
          await hashPassword(originPassword),
          role,
          new Date().toISOString(),
        )
        .run();
      const result = await call("/api/auth/login", undefined, {
        email,
        password: originPassword,
      });
      assert.equal(result.status, 200);
      return { email, cookie: result.headers.get("set-cookie")!.split(";")[0] };
    }
    const root = await admin("SUPER_ADMIN");
    const limited = await admin("ADMIN");
    const input = {
      action: "save",
      host: "127.0.0.1",
      port: 3465,
      encryption: "starttls",
      senderName: "Synthetic FEDMOGA",
      senderEmail: "sender@example.invalid",
      username,
      password: secret!,
    };
    for (const cookie of [undefined, limited.cookie]) {
      const status = cookie ? 403 : 401;
      assert.equal((await call(endpoint, cookie)).status, status);
      assert.equal((await call(endpoint, cookie, input)).status, status);
      assert.equal(
        (await call(endpoint, cookie, { action: "test" })).status,
        status,
      );
      assert.equal(
        (await call(endpoint, cookie, { action: "send", recipient })).status,
        status,
      );
    }
    assert.equal(
      (
        await call(endpoint, root.cookie, {
          ...input,
          host: "127.0.0.1",
          port: 3311,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await call(endpoint, root.cookie, {
          ...input,
          senderEmail: "not-an-email",
        })
      ).status,
      400,
    );
    const saved = await call(endpoint, root.cookie, input);
    assert.equal(saved.status, 200, await saved.clone().text());
    const stored = await db
      .prepare("SELECT value FROM settings WHERE \`key\`='smtp_configuration'")
      .first<{ value: string }>();
    assert.ok(stored);
    for (const sensitive of [username, secret!, input.senderEmail])
      assert.ok(!stored.value.includes(sensitive));

    async function checkSafe(response: Response) {
      const raw = await response.text();
      assert.ok(!raw.includes(username));
      assert.ok(!raw.includes(secret!));
      const data = JSON.parse(raw);
      assert.equal("password" in data, false);
      assert.equal("username" in data, false);
      return data;
    }
    const safe = await checkSafe(await call(endpoint, root.cookie));
    assert.equal(safe.connectionStatus, "verified");
    assert.ok(safe.lastSuccessfulTest);
    assert.equal(safe.savedCredentials, true);
    const second = await call(endpoint, root.cookie, { action: "test" });
    assert.equal(second.status, 200, await second.clone().text());
    assert.equal((await checkSafe(second)).connectionStatus, "verified");
    const bad = await call(endpoint, root.cookie, {
      ...input,
      password: "intentionally-incorrect-mail-password",
    });
    assert.equal(bad.status, 503, await bad.clone().text());
    assert.match((await checkSafe(bad)).error, /authentication failed/);
    assert.equal(
      (
        await db
          .prepare(
            "SELECT value FROM settings WHERE \`key\`='smtp_configuration'",
          )
          .first<{ value: string }>()
      )?.value,
      stored.value,
    );

    await writeFile(capturePath! + ".reject", "reject one authentication");
    const failedCheck = await call(endpoint, root.cookie, { action: "test" });
    assert.equal(failedCheck.status, 503);
    await checkSafe(failedCheck);
    const failedStatus = await checkSafe(await call(endpoint, root.cookie));
    assert.equal(failedStatus.connectionStatus, "failed");
    assert.ok(failedStatus.lastSuccessfulTest);
    assert.equal(
      (await call(endpoint, root.cookie, { action: "test" })).status,
      200,
    );

    const sent = await call(endpoint, root.cookie, {
      action: "send",
      recipient,
    });
    assert.equal(sent.status, 200, await sent.clone().text());
    await checkSafe(sent);
    const jobKey = "smtp-integration:" + suffix;
    await enqueueMail(
      jobKey,
      brandedMail(
        recipient,
        "Phase 7 queued receipt " + suffix,
        "Synthetic receipt",
        ["Mail sink test"],
      ),
    );
    await db
      .prepare(
        "UPDATE email_jobs SET created_at='2000-01-01T00:00:00.000Z',available_at='2999-01-01T00:00:00.000Z' WHERE dedupe_key=?",
      )
      .bind(jobKey)
      .run();
    assert.equal(
      (await call("/api/admin/email/process", undefined, {})).status,
      401,
    );
    assert.equal(
      (await call("/api/admin/email/process", limited.cookie, {})).status,
      200,
    );
    assert.equal(
      (
        await db
          .prepare("SELECT status FROM email_jobs WHERE dedupe_key=?")
          .bind(jobKey)
          .first<{ status: string }>()
      )?.status,
      "SENT",
    );
    const capture = await readFile(capturePath!, "utf8");
    assert.match(capture, new RegExp(recipient));
    assert.ok(capture.includes("FEDMOGA SMTP test"));
    assert.ok(capture.includes("Phase 7 queued receipt " + suffix));

    const { results: events } = await db
      .prepare(
        "SELECT action FROM audit_logs WHERE actor=? AND action LIKE 'smtp.%'",
      )
      .bind(root.email)
      .all<{ action: string }>();
    for (const action of [
      "smtp.save.succeeded",
      "smtp.save.failed",
      "smtp.test.succeeded",
      "smtp.test.failed",
      "smtp.send.succeeded",
    ])
      assert.ok(
        events.some((e) => e.action === action),
        action,
      );

    const activeKey = process.env.FEDMOGA_SMTP_ENCRYPTION_KEY;
    try {
      process.env.FEDMOGA_SMTP_ENCRYPTION_KEY = "7c".repeat(32);
      await assert.rejects(effectiveSmtp(), /could not be decrypted/);
      process.env.FEDMOGA_SMTP_PREVIOUS_ENCRYPTION_KEY = activeKey;
      const existing = await effectiveSmtp();
      assert.ok(
        existing.config?.password === secret,
        "previous key should decrypt the original SMTP credentials",
      );
      const rotated = smtpCandidate(
        { ...input, username: "", password: "" },
        existing.config,
      );
      assert.notEqual(rotated.cipher, JSON.parse(stored.value).cipher);
    } finally {
      process.env.FEDMOGA_SMTP_ENCRYPTION_KEY = activeKey;
      delete process.env.FEDMOGA_SMTP_PREVIOUS_ENCRYPTION_KEY;
    }
  },
);
