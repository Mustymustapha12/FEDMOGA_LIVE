import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { database, getPool, transaction } from "../server/database";
import { addDays, today } from "../server/calendar";
import { hashPassword } from "../server/security";
import { putSetting } from "../app/lib";
import { processMailJobs } from "../server/mail-jobs";
import { csvLine } from "../app/report-data";

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && char === ",") {
      row.push(cell);
      cell = "";
    } else if (!quoted && char === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else cell += char;
  }
  if (row.length || cell) rows.push([...row, cell]);
  return rows;
}
test("CSV escaping protects formulas, leading controls, quotes and multiline values", () => {
  const values = [
    "=2+2",
    " +2",
    "\tword",
    "+234 123",
    "@abc",
    "-5",
    'x,"y"\ncontinued',
    "normal",
  ];
  assert.deepEqual(parseCsv(csvLine(values))[0], [
    "'=2+2",
    "' +2",
    "'\tword",
    "'+234 123",
    "'@abc",
    "'-5",
    'x,"y"\ncontinued',
    "normal",
  ]);
});

const base = process.env.FEDMOGA_APP_TEST_URL;
const capture = process.env.FEDMOGA_SMTP_TEST_CAPTURE_PATH;
const smtpSecret = process.env.FEDMOGA_SMTP_TEST_PASSWORD;
after(async () => {
  if (base) await getPool().end();
});

test(
  "reports reconcile authoritative records, stream every match and protect reminder delivery",
  { skip: !base || !capture || !smtpSecret },
  async () => {
    assert.match(process.env.DB_NAME || "", /_test$/);
    assert.equal(process.env.FEDMOGA_SMTP_ALLOWED_ENDPOINTS, "127.0.0.1:3465");
    assert.equal(process.env.ALLOW_LIVE_PAYMENTS, "false");
    const db = database();
    const now = new Date().toISOString();
    const date = today(),
      tag = randomUUID().slice(0, 8);
    const regPrefix = "P8 Registration " + tag,
      memberPrefix = "P8 Member " + tag;
    const actorPassword = "Synthetic-report-tests-123";
    const hash = await hashPassword(actorPassword);
    const provider = "FEDMOGA-" + randomUUID();
    await putSetting("dues_collection_start", "2000-01-01");
    await putSetting("paystack_mode", "test");
    for (const [key, value] of [
      ["monthly", "1000"],
      ["quarterly", "2500"],
      ["annually", "9000"],
      ["grace_days", "30"],
    ])
      await putSetting("dues_" + key, value);

    function call(path: string, cookie?: string, body?: unknown) {
      return fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin: process.env.APP_URL!,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    }
    async function login(email: string, role: string) {
      const res = await call("/api/auth/login", undefined, {
        email,
        password: actorPassword,
      });
      assert.equal(res.status, 200, await res.clone().text());
      assert.equal((await res.json()).role, role);
      const cookie = res.headers
        .getSetCookie()
        .find((line) =>
          line.startsWith(
            role === "MEMBER" ? "fedmoga_member_session=" : "fedmoga_session=",
          ),
        );
      assert.ok(cookie);
      return { cookie: cookie.split(";")[0], email };
    }
    async function admin(role: string) {
      const email = role.toLowerCase() + "-p8-" + tag + "@example.invalid";
      await db
        .prepare(
          "INSERT INTO admins(id,email,role,password_hash,active,created_at) VALUES(?,?,?,?,1,?)",
        )
        .bind(randomUUID(), email, role, hash, now)
        .run();
      return login(email, role);
    }

    const root = await admin("SUPER_ADMIN"),
      operator = await admin("ADMIN");
    const completed = await transaction(async (tx) => {
      let registrationId = "";
      for (let i = 0; i < 508; i++) {
        const id = randomUUID();
        const status =
          i === 0 || i === 1 ? "SUCCESS" : i === 2 ? "FAILED" : "PENDING";
        const person =
          i === 3
            ? '=SUM(1,2) "' + regPrefix + '"\nline'
            : regPrefix + " Applicant";
        await tx
          .prepare(
            `INSERT INTO payments(id,full_name,email,phone,amount,status,created_at,completed,reference,mode,amount_kobo,paid_at)
         VALUES(?,?,?,'08050001111',5000,?,?,?,?,'test',500000,?)`,
          )
          .bind(
            id,
            person,
            "registration-" + tag + "@example.invalid",
            status,
            now,
            i === 0 ? 1 : 0,
            i === 0 ? provider : "FEDMOGA-" + randomUUID(),
            status === "SUCCESS" ? now : null,
          )
          .run();
        if (i === 0) {
          registrationId = randomUUID();
          await tx
            .prepare(
              "INSERT INTO registrations(id,payment_id,number,answers,created_at) VALUES(?,?,?,?,?)",
            )
            .bind(registrationId, id, "P8-" + tag, "{}", now)
            .run();
        }
      }
      return registrationId;
    });
    const bank = {
      name: regPrefix + " Bank",
      email: "bank-" + tag + "@example.invalid",
      phone: "08050002222",
      amount: "5000",
      paidDate: date,
      externalReference: "BANK-P8-" + tag,
    };
    const manual = "/api/admin/payments/manual";
    assert.equal(
      (
        await call(manual, operator.cookie, {
          action: "submit-bank",
          mode: "test",
          entry: bank,
        })
      ).status,
      201,
    );

    const report = "/api/admin/reports?";
    const name = encodeURIComponent(regPrefix);
    const registration = report + "kind=registrations&name=" + name;
    async function json(path: string, cookie: string, body?: unknown) {
      const res = await call(path, cookie, body);
      assert.equal(res.status, 200, await res.clone().text());
      return res.json();
    }
    async function csv(path: string, cookie: string) {
      const response = await call(path + "&format=csv", cookie);
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(
        response.headers.get("content-disposition") || "",
        /attachment/,
      );
      return parseCsv(await response.text());
    }
    const rows = await json(registration, operator.cookie);
    assert.equal(rows.total, 509);
    assert.equal(rows.rows.length, 25);
    assert.equal(Number(rows.summary.completed), 1);
    assert.equal(Number(rows.summary.incomplete), 508);
    assert.equal(Number(rows.summary.paid), 2);
    assert.equal(Number(rows.summary.pending), 505);
    assert.equal(Number(rows.summary.failed), 1);
    assert.equal(Number(rows.summary.awaiting), 1);
    assert.equal(Number(rows.summary.registrationPaidKobo), 1000000);
    const previewBank = await json(
      registration + "&method=manual&status=AWAITING_APPROVAL",
      root.cookie,
    );
    assert.equal(previewBank.total, 1);
    assert.equal(previewBank.rows[0].paidAt, null);
    assert.equal(Number(previewBank.summary.paid), 0);
    const combination = await json(
      registration +
        "&method=online&status=SUCCESS&completion=completed&registrationFrom=" +
        date +
        "&paymentTo=" +
        date,
      root.cookie,
    );
    assert.equal(combination.total, 1);
    assert.equal(combination.rows[0].registrationId, completed);
    assert.equal(combination.rows[0].reference, provider);

    const registrationCsv = await csv(registration, operator.cookie);
    assert.equal(registrationCsv.length - 1, rows.total);
    assert.equal(new Set(registrationCsv.slice(1).map((r) => r[13])).size, 509);
    assert.equal(registrationCsv[0].at(-1), "S/N");
    assert.deepEqual(
      registrationCsv.slice(1).map((row) => Number(row.at(-1))),
      Array.from({ length: 509 }, (_, index) => index + 1),
    );
    const descending = await csv(
      registration + "&direction=desc",
      operator.cookie,
    );
    assert.deepEqual(
      descending.slice(1).map((row) => Number(row.at(-1))),
      Array.from({ length: 509 }, (_, index) => 509 - index),
    );
    assert.deepEqual(
      descending.slice(1).map((row) => row[13]),
      registrationCsv
        .slice(1)
        .reverse()
        .map((row) => row[13]),
    );
    const ascendingPageTwo = await json(
      registration + "&page=2",
      operator.cookie,
    );
    assert.deepEqual(
      ascendingPageTwo.rows.map((row: { reference: string }) => row.reference),
      registrationCsv.slice(26, 51).map((row) => row[13]),
    );
    assert.equal(
      (await call(registration + "&direction=invalid", operator.cookie)).status,
      400,
    );
    assert.ok(
      registrationCsv.some(
        (values) => values[3] === "'=SUM(1,2) \"" + regPrefix + '"\nline',
      ),
    );
    assert.equal(
      (
        await call(manual, root.cookie, {
          action: "single",
          mode: "test",
          entry: bank,
          confirmed: false,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await call(manual, root.cookie, {
          action: "approve-bank",
          mode: "test",
          id: (
            await json(registration + "&status=AWAITING_APPROVAL", root.cookie)
          ).rows[0].rowKey.slice("intake:".length),
          confirmed: true,
        })
      ).status,
      200,
    );
    const approved = await json(
      registration + "&method=manual&status=SUCCESS",
      operator.cookie,
    );
    assert.equal(approved.total, 1);
    assert.equal(
      approved.rows[0].reference,
      bank.externalReference.toUpperCase(),
    );
    assert.equal(approved.rows[0].approvedBy, root.email);
    assert.equal(
      (await json(registration + "&status=AWAITING_APPROVAL", root.cookie))
        .total,
      0,
    );
    assert.equal((await json(registration, root.cookie)).total, 509);

    const rejectedBank = {
      ...bank,
      name: "Remediation Bank Rejection",
      externalReference: bank.externalReference + "-REJECT",
    };
    const submission = await call(manual, operator.cookie, {
      action: "submit-bank",
      mode: "test",
      entry: rejectedBank,
    });
    assert.equal(submission.status, 201);
    const rejected = await submission.json();
    const decision = { id: rejected.id, mode: "test", confirmed: true };
    assert.equal(
      (await call(manual, "", { ...decision, action: "reject-bank" })).status,
      401,
    );
    assert.equal(
      (
        await call(manual, operator.cookie, {
          ...decision,
          action: "reject-bank",
          confirmed: false,
        })
      ).status,
      400,
    );
    const competing = await Promise.all(
      [operator.cookie, root.cookie].map((cookie) =>
        call(manual, cookie, { ...decision, action: "reject-bank" }),
      ),
    );
    assert.deepEqual(
      competing.map((response) => response.status).sort(),
      [200, 409],
    );
    assert.equal(
      (await call(manual, root.cookie, { ...decision, action: "approve-bank" }))
        .status,
      409,
    );
    assert.equal(
      (
        await call(manual, root.cookie, {
          action: "single",
          mode: "test",
          confirmed: true,
          entry: rejectedBank,
        })
      ).status,
      409,
    );
    const rejectedReport =
      report +
      "kind=registrations&mode=all&method=manual&status=REJECTED&name=Remediation%20Bank%20Rejection";
    const rejectedPage = await json(rejectedReport, root.cookie);
    assert.equal(rejectedPage.total, 1);
    assert.ok(rejectedPage.rows[0].rejectedBy);
    assert.equal(rejectedPage.rows[0].approvedBy, null);
    assert.equal(Number(rejectedPage.summary.registrationPaidKobo), 0);
    const incomplete = await json(
      registration.replace("mode=test", "mode=all") +
        "&completion=paid-incomplete",
      root.cookie,
    );
    assert.ok(incomplete.total > 0);
    assert.ok(
      incomplete.rows.every(
        (row: { status: string; completed: number }) =>
          row.status === "SUCCESS" && !row.completed,
      ),
    );
    async function member(
      label: string,
      plan: string,
      paidUntil: string | null,
    ) {
      const id = randomUUID(),
        payment = randomUUID(),
        registration = randomUUID();
      const address =
        label.toLowerCase().replaceAll(" ", "-") +
        "-" +
        tag +
        "@example.invalid";
      const name = memberPrefix + " " + label;
      await db
        .prepare(
          `INSERT INTO payments(id,full_name,email,phone,amount,status,created_at,completed,reference,mode,amount_kobo,paid_at)
      VALUES(?,?,?,'08050003333',5000,'SUCCESS',?,1,?,'test',500000,?)`,
        )
        .bind(payment, name, address, now, "FEDMOGA-" + randomUUID(), now)
        .run();
      await db
        .prepare(
          "INSERT INTO registrations(id,payment_id,number,answers,created_at) VALUES(?,?,?,?,?)",
        )
        .bind(registration, payment, "P8-" + randomUUID(), "{}", now)
        .run();
      await db
        .prepare(
          `INSERT INTO members(id,registration_id,email,name,phone,mode,password_hash,email_verified_at,preferred_plan,paid_until,created_at)
      VALUES(?,?,?,?,'08050003333','test',?,?,?,?,?)`,
        )
        .bind(id, registration, address, name, hash, now, plan, paidUntil, now)
        .run();
      return { id, address, name };
    }
    const first = await member("Notice First", "monthly", addDays(date, -5));
    const second = await member("Notice Second", "quarterly", null);
    const third = await member("Notice Third", "annually", null);
    const fourth = await member("Notice Fourth", "monthly", null);
    const active = await member("Notice Active", "monthly", addDays(date, 6));
    for (let i = 0; i < 23; i++) await member("Row " + i, "annually", null);
    const receipt = "FEDMOGA-DUES-" + randomUUID(),
      attempt = "FEDMOGA-DUES-" + randomUUID();
    await db
      .prepare(
        `INSERT INTO dues_payments(id,member_id,reference,plan,amount_kobo,mode,source,status,period_start,period_end,created_at,paid_at)
      VALUES(?,?,?,'monthly',100000,'test','Paystack','SUCCESS',?,?,?,?),(?,?,?,'monthly',100000,'test','Paystack','PENDING',NULL,NULL,?,NULL)`,
      )
      .bind(
        randomUUID(),
        active.id,
        receipt,
        date,
        addDays(date, 6),
        now,
        now,
        randomUUID(),
        active.id,
        attempt,
        now,
      )
      .run();

    const membership =
      report + "kind=members&name=" + encodeURIComponent(memberPrefix);
    const members = await json(membership, root.cookie);
    assert.equal(members.total, 28);
    assert.equal(members.rows.length, 25);
    assert.equal(Number(members.summary.active), 1);
    assert.equal(Number(members.summary.owing), 27);
    assert.equal(Number(members.summary.expiring), 1);
    assert.equal(Number(members.summary.confirmedPayments), 1);
    assert.equal(Number(members.summary.pendingPayments), 1);
    assert.equal(Number(members.summary.estimatedOutstanding), 220500);
    assert.equal((await csv(membership, operator.cookie)).length - 1, 28);
    const current = await json(
      membership +
        "&status=active&plan=monthly&expiryFrom=" +
        date +
        "&paymentFrom=" +
        date,
      operator.cookie,
    );
    assert.equal(current.total, 1);
    assert.equal(current.rows[0].id, active.id);
    assert.equal(Number(current.rows[0].paidKobo), 100000);
    assert.equal(Number(current.summary.pendingPayments), 0);
    assert.equal(
      (
        await json(
          report + "kind=payments&category=dues&reference=" + receipt,
          operator.cookie,
        )
      ).rows[0].memberId,
      active.id,
    );
    assert.equal(
      Number(
        (
          await json(
            report + "kind=payments&category=dues&reference=" + attempt,
            root.cookie,
          )
        ).summary.duesPaidKobo,
      ),
      0,
    );
    assert.equal(
      (
        await json(
          report + "kind=payments&category=registration&reference=" + provider,
          root.cookie,
        )
      ).total,
      1,
    );

    const endpoint = "/api/admin/dues/reminders";
    const authMember = await login(active.address, "MEMBER");
    for (const cookie of [undefined, authMember.cookie]) {
      assert.equal((await call(registration, cookie)).status, 401);
      assert.equal(
        (await call(membership + "&format=csv", cookie)).status,
        401,
      );
      assert.equal(
        (
          await call(endpoint, cookie, {
            action: "preview",
            memberId: first.id,
          })
        ).status,
        401,
      );
      assert.equal((await call(endpoint, cookie)).status, 401);
    }
    assert.equal(
      (await call(registration + "&paymentFrom=2026-02-30", operator.cookie))
        .status,
      400,
    );
    assert.equal(
      (
        await call("/api/admin/members/action", operator.cookie, {
          id: first.id,
          action: "reminder",
        })
      ).status,
      409,
    );
    const excluded = await json(endpoint, operator.cookie, {
      action: "preview",
      memberId: active.id,
    });
    assert.equal(excluded.count, 0);
    assert.equal(excluded.token, null);

    const one = await json(endpoint, operator.cookie, {
      action: "preview",
      memberId: first.id,
    });
    assert.equal(one.count, 1);
    assert.equal(one.total, 1000);
    assert.equal(one.recipients[0].email, first.address);
    assert.ok(one.paymentInstructions);
    const bulk = await json(endpoint, root.cookie, {
      action: "preview",
      filters: { name: memberPrefix + " Notice" },
    });
    assert.equal(bulk.count, 4);
    assert.equal(bulk.total, 13500);
    assert.equal(
      (await json(endpoint, root.cookie)).reminders.filter(
        (r: { name: string }) => r.name.includes(tag),
      ).length,
      0,
    );
    assert.equal(
      (
        await call(endpoint, operator.cookie, {
          action: "confirm",
          token: one.token,
          confirmed: false,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await call(endpoint, root.cookie, {
          action: "confirm",
          token: one.token,
          confirmed: true,
        })
      ).status,
      409,
    );
    const repeat = await Promise.all(
      [1, 2].map(() =>
        json(endpoint, operator.cookie, {
          action: "confirm",
          token: one.token,
          confirmed: true,
        }),
      ),
    );
    assert.deepEqual(repeat.map((r) => r.queued).sort(), [0, 1]);
    const batch = await json(endpoint, root.cookie, {
      action: "confirm",
      token: bulk.token,
      confirmed: true,
    });
    assert.deepEqual(batch, { queued: 3, duplicates: 1, changed: 0 });
    const queued = await json(endpoint, root.cookie);
    assert.ok(
      queued.reminders.some(
        (r: { memberId: string; actor: string; type: string }) =>
          r.memberId === first.id &&
          r.actor === operator.email &&
          r.type === "individual",
      ),
    );
    assert.ok(
      queued.reminders.some(
        (r: { memberId: string; actor: string; type: string }) =>
          r.memberId === second.id &&
          r.actor === root.email &&
          r.type === "bulk",
      ),
    );

    const smtp = await call("/api/admin/email/smtp", root.cookie, {
      action: "save",
      host: "127.0.0.1",
      port: 3465,
      encryption: "starttls",
      username: "smtp-fixture@example.invalid",
      password: smtpSecret,
      senderName: "FEDMOGA Stage",
      senderEmail: "report-stage@example.invalid",
    });
    assert.equal(smtp.status, 200, await smtp.clone().text());
    const job = (id: string) => "dues-reminder-v2:" + id + ":" + date;
    const status = (id: string) =>
      db
        .prepare(
          "SELECT status,attempts,last_error FROM email_jobs WHERE dedupe_key=?",
        )
        .bind(job(id))
        .first<{
          status: string;
          attempts: number;
          last_error: string | null;
        }>();
    async function prioritize(id: string) {
      await db
        .prepare(
          "UPDATE email_jobs SET created_at='1990-01-01T00:00:00.000Z',available_at='1990-01-01T00:00:00.000Z' WHERE dedupe_key=?",
        )
        .bind(job(id))
        .run();
    }
    await prioritize(first.id);
    await writeFile(capture! + ".defer", first.address);
    assert.equal((await processMailJobs(1)).failed, 1);
    assert.equal((await status(first.id))?.status, "PENDING");
    assert.equal((await status(first.id))?.attempts, 1);
    await prioritize(first.id);
    assert.equal((await processMailJobs(1)).sent, 1);
    assert.equal((await status(first.id))?.status, "SENT");
    assert.equal((await status(first.id))?.attempts, 2);

    await prioritize(second.id);
    await writeFile(capture! + ".reject-recipient", second.address);
    assert.equal((await processMailJobs(1)).failed, 1);
    assert.equal((await status(second.id))?.status, "FAILED");
    await db
      .prepare("UPDATE members SET paid_until=? WHERE id=?")
      .bind(addDays(date, 30), third.id)
      .run();
    await prioritize(third.id);
    await processMailJobs(1);
    assert.equal((await status(third.id))?.status, "SKIPPED");
    await prioritize(fourth.id);
    await db
      .prepare(
        "UPDATE email_jobs SET status='PROCESSING',locked_until='1990-01-01T00:00:00.000Z' WHERE dedupe_key=?",
      )
      .bind(job(fourth.id))
      .run();
    await processMailJobs(1);
    assert.equal((await status(fourth.id))?.status, "UNCERTAIN");
    const captured = await readFile(capture!, "utf8");
    assert.equal(
      captured
        .split("\n")
        .filter(
          (line) =>
            line.includes(first.address) &&
            line.includes("FEDMOGA membership dues reminder"),
        ).length,
      1,
    );
    for (const row of [second, third, fourth])
      assert.ok(
        !captured
          .split("\n")
          .some(
            (line) =>
              line.includes(row.address) &&
              line.includes("FEDMOGA membership dues reminder"),
          ),
      );
    const audit = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE actor=? AND action='dues_reminder.confirmed'",
      )
      .bind(root.email)
      .first<{ n: number }>();
    assert.equal(audit?.n, 1);
    const recycle = "/api/admin/recycle-bin";
    const dues = await db
      .prepare("SELECT id FROM dues_payments WHERE reference=?")
      .bind(receipt)
      .first<{ id: string }>();
    assert.ok(dues);
    const archive = {
      action: "archive",
      kind: "dues",
      id: dues.id,
      confirmed: true,
    };
    assert.equal((await call(recycle, undefined, archive)).status, 401);
    assert.equal((await call(recycle, authMember.cookie, archive)).status, 401);
    assert.equal(
      (await call(recycle, operator.cookie, { ...archive, confirmed: false }))
        .status,
      400,
    );
    const duesBatch = await json(recycle, operator.cookie, archive);
    assert.equal((await call(recycle, operator.cookie, archive)).status, 409);
    const duesReport =
      report + "kind=payments&category=dues&reference=" + receipt;
    assert.equal((await json(duesReport, operator.cookie)).total, 0);
    assert.equal((await csv(duesReport, operator.cookie)).length, 1);
    assert.equal(
      (await json(recycle + "?id=" + duesBatch.id, root.cookie)).records[0]
        .details.label,
      receipt,
    );
    assert.equal(
      (await csv(recycle + "?id=" + duesBatch.id, root.cookie)).length,
      2,
    );
    await json(recycle, root.cookie, {
      action: "restore",
      id: duesBatch.id,
      confirmed: true,
    });
    assert.equal((await json(duesReport, operator.cookie)).total, 1);

    const payment = await db
      .prepare("SELECT payment_id AS id FROM registrations WHERE id=?")
      .bind(completed)
      .first<{ id: string }>();
    assert.ok(payment);
    const paymentBatch = await json(recycle, root.cookie, {
      action: "archive",
      kind: "payment",
      id: payment.id,
      confirmed: true,
    });
    assert.equal(
      (
        await json(
          report + "kind=payments&reference=" + provider,
          operator.cookie,
        )
      ).total,
      0,
    );
    assert.ok(
      await db
        .prepare("SELECT id FROM registrations WHERE payment_id=?")
        .bind(payment.id)
        .first(),
    );
    await json(recycle, root.cookie, {
      action: "restore",
      id: paymentBatch.id,
      confirmed: true,
    });

    const memberBatch = await json(recycle, operator.cookie, {
      action: "archive",
      kind: "member",
      id: active.id,
      confirmed: true,
    });
    assert.equal((await json(membership, root.cookie)).total, 27);
    assert.equal((await csv(membership, root.cookie)).length, 28);
    assert.equal(
      (await call("/api/member/state", authMember.cookie)).status,
      401,
    );
    const memberSnapshot = await json(
      recycle + "?id=" + memberBatch.id,
      root.cookie,
    );
    assert.deepEqual(
      memberSnapshot.records.map((record: { kind: string }) => record.kind),
      ["dues", "dues", "member", "payment", "registration"],
    );
    assert.doesNotMatch(
      JSON.stringify(memberSnapshot),
      /password_hash|auth_version/,
    );
    assert.equal(
      (
        await db
          .prepare("SELECT COUNT(*) AS n FROM dues_payments WHERE member_id=?")
          .bind(active.id)
          .first<{ n: number }>()
      )?.n,
      2,
    );
    await json(recycle, root.cookie, {
      action: "restore",
      id: memberBatch.id,
      confirmed: true,
    });
    assert.equal((await json(membership, root.cookie)).total, 28);
    assert.equal(
      (await call("/api/member/state", authMember.cookie)).status,
      401,
    );
    assert.equal(
      (
        await call(recycle, operator.cookie, {
          action: "archive",
          kind: "admin",
          id: randomUUID(),
          confirmed: true,
        })
      ).status,
      403,
    );
    const bankRecord = await db
      .prepare(
        "SELECT id FROM bank_transfer_submissions WHERE external_reference=?",
      )
      .bind(rejectedBank.externalReference)
      .first<{ id: string }>();
    assert.ok(bankRecord);
    const bankBatch = await json(recycle, operator.cookie, {
      action: "archive",
      kind: "transfer",
      id: bankRecord.id,
      confirmed: true,
    });
    assert.equal(
      (
        await json(
          report +
            "kind=registrations&reference=" +
            rejectedBank.externalReference,
          root.cookie,
        )
      ).total,
      0,
    );
    assert.equal(
      (
        await call(manual, root.cookie, {
          action: "approve-bank",
          mode: "test",
          id: bankRecord.id,
          confirmed: true,
        })
      ).status,
      404,
    );
    await json(recycle, root.cookie, {
      action: "restore",
      id: bankBatch.id,
      confirmed: true,
    });
    assert.equal(
      (
        await json(
          report +
            "kind=registrations&reference=" +
            rejectedBank.externalReference,
          root.cookie,
        )
      ).total,
      1,
    );
    const ids = await db
      .prepare("SELECT id,email FROM admins WHERE email IN (?,?)")
      .bind(root.email, operator.email)
      .all<{ id: string; email: string }>();
    const rootId = ids.results.find((item) => item.email === root.email)!.id;
    const operatorId = ids.results.find(
      (item) => item.email === operator.email,
    )!.id;
    assert.equal(
      (
        await call(recycle, root.cookie, {
          action: "archive",
          kind: "admin",
          id: rootId,
          confirmed: true,
        })
      ).status,
      403,
    );
    const adminBatch = await json(recycle, root.cookie, {
      action: "archive",
      kind: "admin",
      id: operatorId,
      confirmed: true,
    });
    assert.equal((await call(recycle, operator.cookie)).status, 401);
    await json(recycle, root.cookie, {
      action: "restore",
      id: adminBatch.id,
      confirmed: true,
    });
    assert.equal((await call(recycle, operator.cookie)).status, 401);
    const events = await db
      .prepare(
        "SELECT action,actor FROM audit_logs WHERE target LIKE ? ORDER BY action",
      )
      .bind("%:" + memberBatch.id)
      .all();
    assert.deepEqual(
      events.results.map(({ action, actor }) => [action, actor]),
      [
        ["recycle.archive", operator.email],
        ["recycle.restore", root.email],
      ],
    );
  },
);
