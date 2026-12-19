import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  addDays,
  membershipStatus,
  renewalPeriod,
  today,
} from "../server/calendar";
import { database, getPool } from "../server/database";
import { verifyDues } from "../server/dues";
import { encryptSecret, putSetting, setting } from "../app/lib";
import { hashPassword } from "../server/security";
import type { MemberList, RenewalList } from "../server/membership-admin";
import type { MemberDetail } from "../server/admin-records";

test("existing Lagos dues boundaries, early renewal and grace remain unchanged", () => {
  assert.equal(today(new Date("2026-04-30T23:00:00Z")), "2026-05-01");
  assert.deepEqual(renewalPeriod("2026-06-30", "quarterly", "2026-06-29"), {
    start: "2026-07-01",
    end: "2026-09-30",
  });
  assert.deepEqual(renewalPeriod("2026-04-30", "monthly", "2026-05-03"), {
    start: "2026-05-03",
    end: "2026-05-31",
  });
  assert.deepEqual(renewalPeriod("2026-12-31", "annually", "2026-12-20"), {
    start: "2027-01-01",
    end: "2027-12-31",
  });
  assert.equal(
    membershipStatus("2026-04-30", "2025-01-01", 1, 30, "2026-05-31"),
    "overdue",
  );
  assert.equal(
    membershipStatus("2026-04-30", "2025-01-01", 1, 30, "2026-06-01"),
    "inactive",
  );
});

const base = process.env.FEDMOGA_APP_TEST_URL;
after(async () => {
  if (base) await getPool().end();
});

test(
  "admin membership queries combine filters and preserve payment, expiry and renewal integrity",
  { skip: !base },
  async () => {
    assert.match(process.env.DB_NAME || "", /_test$/);
    const db = database();
    const origin = process.env.APP_URL!;
    const date = today();
    const now = new Date().toISOString();
    const suffix = randomUUID().slice(0, 8);
    const prefix = "Membership Six " + suffix;
    const password = "Synthetic-membership-view-password-123";
    const email = (part: string) => part + "-" + suffix + "@example.invalid";
    const realFetch = globalThis.fetch;
    const original = await Promise.all(
      [
        "dues_collection_start",
        "dues_monthly",
        "dues_quarterly",
        "dues_annually",
        "dues_grace_days",
        "paystack_test_secret",
      ].map(async (key) => [key, await setting(key)] as const),
    );
    for (const [key, val] of [
      ["dues_collection_start", "2000-01-01"],
      ["dues_monthly", "1100"],
      ["dues_quarterly", "2900"],
      ["dues_annually", "8700"],
      ["dues_grace_days", "5"],
    ])
      await putSetting(key, val);
    await putSetting(
      "paystack_test_secret",
      await encryptSecret("membership-test-provider-fixture"),
    );

    function call(path: string, cookie?: string, body?: unknown) {
      return realFetch(base + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "manual",
      });
    }
    async function signIn(address: string, role: string) {
      const result = await call("/api/auth/login", undefined, {
        email: address,
        password,
      });
      assert.equal(result.status, 200, await result.clone().text());
      assert.equal((await result.json()).role, role);
      const cookie = result.headers
        .getSetCookie()
        .find((value) =>
          value.startsWith(
            role === "MEMBER" ? "fedmoga_member_session=" : "fedmoga_session=",
          ),
        );
      assert.ok(cookie);
      return cookie.split(";")[0];
    }
    async function admin(role: string) {
      const address = email(role.toLowerCase());
      await db
        .prepare(
          "INSERT INTO admins(id,email,password_hash,role,active,created_at) VALUES(?,?,?,?,1,?)",
        )
        .bind(randomUUID(), address, await hashPassword(password), role, now)
        .run();
      return signIn(address, role);
    }

    const memberPassword = await hashPassword(password);
    async function seedMember(
      label: string,
      plan: string,
      paidUntil: string | null,
      options: { enabled?: number; mode?: string; created?: string } = {},
    ) {
      const id = randomUUID(),
        paymentId = randomUUID(),
        registrationId = randomUUID();
      const name = prefix + " " + label;
      const address = email(label.toLowerCase().replace(/ /g, "-"));
      const phone = label === "Overdue" ? "08060123456" : "08060987654";
      const mode = options.mode ?? "test";
      const created = options.created ?? now;
      await db
        .prepare(
          `INSERT INTO payments(id,full_name,email,phone,amount,status,created_at,completed,reference,mode,amount_kobo,paid_at)
        VALUES(?,?,?,?,5000,'SUCCESS',?,1,?,?,500000,?)`,
        )
        .bind(
          paymentId,
          name,
          address,
          phone,
          created,
          "FEDMOGA-" + randomUUID(),
          mode,
          created,
        )
        .run();
      await db
        .prepare(
          "INSERT INTO registrations(id,payment_id,number,answers,created_at) VALUES(?,?,?,?,?)",
        )
        .bind(
          registrationId,
          paymentId,
          "MEM6-" + randomUUID(),
          JSON.stringify({ year: "2007" }),
          created,
        )
        .run();
      await db
        .prepare(
          `INSERT INTO members(id,registration_id,email,name,phone,mode,password_hash,email_verified_at,enabled,preferred_plan,paid_until,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          registrationId,
          address,
          name,
          phone,
          mode,
          memberPassword,
          created,
          options.enabled ?? 1,
          plan,
          paidUntil,
          created,
        )
        .run();
      return {
        id,
        address,
        name,
        phone,
        mode,
        plan,
        paidUntil,
        created,
        enabled: options.enabled ?? 1,
      };
    }
    async function seedDues(
      memberId: string,
      plan: string,
      amount: number,
      start?: string,
      end?: string,
    ) {
      const id = randomUUID(),
        reference = "FEDMOGA-DUES-" + randomUUID();
      await db
        .prepare(
          `INSERT INTO dues_payments (id,member_id,reference,plan,amount_kobo,charged_kobo,mode,source,status,period_start,period_end,created_at,paid_at)
      VALUES(?,?,?,?,?,?,'test','Paystack',?,?,?,?,?)`,
        )
        .bind(
          id,
          memberId,
          reference,
          plan,
          amount,
          start ? amount : null,
          start ? "SUCCESS" : "PENDING",
          start ?? null,
          end ?? null,
          now,
          start ? now : null,
        )
        .run();
      return { id, reference, amount };
    }

    try {
      const root = await admin("SUPER_ADMIN");
      const operator = await admin("ADMIN");
      const near = await seedMember("Near Expiry", "monthly", addDays(date, 3));
      const owing = await seedMember("Owing", "quarterly", null, {
        created: addDays(date, -20) + "T12:00:00.000Z",
      });
      const overdue = await seedMember(
        "Overdue",
        "annually",
        addDays(date, -6),
      );
      const inactive = await seedMember(
        "Past Grace",
        "annually",
        addDays(date, -7),
      );
      const exact = await seedMember("Expires Today", "monthly", date);
      const disabled = await seedMember(
        "Disabled",
        "monthly",
        addDays(date, 2),
        { enabled: 0 },
      );
      await seedMember("Live Mode", "monthly", date, { mode: "live" });
      for (let index = 0; index < 25; index++)
        await seedMember("Page " + index, "monthly", addDays(date, 60));
      const startingPayment = await seedDues(
        near.id,
        "monthly",
        110000,
        addDays(date, -10),
        near.paidUntil!,
      );
      const candidate = await seedDues(near.id, "monthly", 110000);
      const abandoned = await seedDues(near.id, "monthly", 999900);
      const annual = await seedDues(overdue.id, "annually", 870000);
      const member = await signIn(near.address, "MEMBER");

      const list = "/api/admin/members/list";
      const ledger = "/api/admin/dues/renewals";
      for (const cookie of [undefined, member]) {
        for (const path of [
          list,
          ledger,
          "/api/admin/members/detail?id=" + overdue.id,
        ])
          assert.equal((await call(path, cookie)).status, 401);
      }
      assert.equal(
        (
          await call("/api/dues/verify", member, {
            reference: annual.reference,
          })
        ).status,
        404,
      );
      const self = await (await call("/api/member/state", member)).json();
      assert.equal(self.member.id, near.id);
      assert.ok(
        self.payments.some(
          (payment: { reference: string }) =>
            payment.reference === startingPayment.reference,
        ),
      );
      assert.ok(
        !self.payments.some(
          (payment: { reference: string }) =>
            payment.reference === annual.reference,
        ),
      );

      async function get<T>(path: string, cookie: string): Promise<T> {
        const result = await call(path, cookie);
        assert.equal(result.status, 200, await result.clone().text());
        assert.equal(result.headers.get("cache-control"), "no-store");
        return result.json();
      }
      const name = encodeURIComponent(prefix);
      for (const role of [root, operator]) {
        const first = await get<MemberList>(list + "?name=" + name, role);
        assert.equal(first.total, 31);
        assert.equal(first.size, 25);
        assert.equal(first.members.length, 25);
        const next = await get<MemberList>(
          list + "?name=" + name + "&page=2",
          role,
        );
        assert.equal(next.total, 31);
        assert.equal(next.members.length, 6);
        assert.equal(
          new Set([...first.members, ...next.members].map((row) => row.id))
            .size,
          31,
        );
        const all = await get<MemberList>(
          list + "?name=" + name + "&size=50",
          role,
        );
        const descending = await get<MemberList>(
          list + "?name=" + name + "&size=50&direction=desc",
          role,
        );
        assert.deepEqual(
          descending.members.map((row) => row.id),
          all.members.map((row) => row.id).reverse(),
        );
        for (const fixture of [
          near,
          owing,
          overdue,
          inactive,
          exact,
          disabled,
        ]) {
          const row = all.members.find(
            (candidate) => candidate.id === fixture.id,
          );
          assert.ok(row);
          assert.equal(
            row.status,
            membershipStatus(
              fixture.paidUntil,
              fixture.created,
              fixture.enabled,
              5,
              date,
            ),
          );
        }
        const nearRow = all.members.find((row) => row.id === near.id);
        assert.equal(nearRow?.outstanding, 0);
        assert.equal(nearRow?.amountPaid, 1100);
        assert.equal(nearRow?.pendingPayments, 2);
        assert.equal(nearRow?.currentPeriod?.plan, "monthly");
        assert.equal(
          all.members.find((row) => row.id === owing.id)?.outstanding,
          2900,
        );
        assert.equal(
          all.members.find((row) => row.id === inactive.id)?.outstanding,
          8700,
        );
        assert.equal(
          all.members.find((row) => row.id === disabled.id)?.outstanding,
          0,
        );
        const cohort = async (value: string) =>
          (
            await get<MemberList>(
              list + "?name=" + name + "&cohort=" + value,
              role,
            )
          ).total;
        assert.equal(await cohort("up-to-date"), 27);
        assert.equal(await cohort("expiring"), 2);
        assert.equal(await cohort("owing"), 3);
        assert.equal(await cohort("overdue"), 1);

        const combined = new URLSearchParams({
          name: prefix.toUpperCase(),
          email: overdue.address.slice(0, 8),
          phone: "123456",
          cohort: "owing",
          status: "overdue",
          plan: "annually",
          expiryFrom: overdue.paidUntil!,
          expiryTo: overdue.paidUntil!,
          size: "10",
        });
        const match = await get<MemberList>(list + "?" + combined, role);
        assert.equal(match.total, 1);
        assert.equal(match.members[0].id, overdue.id);
        assert.equal(match.members[0].outstanding, 8700);
        const empty = await get<MemberList>(list + "?name=%25", role);
        assert.equal(empty.total, 0);
        assert.deepEqual(empty.members, []);
        const own = await get<MemberDetail>(
          "/api/admin/members/detail?id=" + owing.id,
          role,
        );
        assert.equal(own.amountPaid, 0);
        assert.equal(own.outstanding, 2900);
        assert.deepEqual(own.dues, []);
        const pending = await get<RenewalList>(
          ledger +
            "?status=PENDING&plan=monthly&search=" +
            encodeURIComponent(near.address),
          role,
        );
        assert.deepEqual(
          new Set(pending.renewals.map((row) => row.reference)),
          new Set([candidate.reference, abandoned.reference]),
        );
        assert.ok(pending.renewals.every((row) => row.paidAt === null));
      }
      for (const path of [
        list + "?size=26",
        list + "?page=0",
        list + "?status=unknown",
        list + "?expiryFrom=2026-02-30",
        list + "?expiryFrom=2026-03-01&expiryTo=2026-02-01",
        ledger + "?plan=weekly",
        ledger + "?status=confirmed",
      ])
        assert.equal((await call(path, root)).status, 400);

      const payments = new Map([
        [
          candidate.reference,
          {
            amount: candidate.amount + 2000,
            address: near.address,
            success: true,
          },
        ],
        [
          annual.reference,
          { amount: annual.amount, address: overdue.address, success: true },
        ],
        [
          abandoned.reference,
          { amount: abandoned.amount, address: near.address, success: false },
        ],
      ]);
      globalThis.fetch = async (url) => {
        const target = new URL(String(url));
        assert.equal(target.origin, "https://api.paystack.co");
        const reference = target.pathname.split("/").pop()!;
        const fixture = payments.get(reference);
        assert.ok(fixture);
        return Response.json({
          status: true,
          data: {
            status: fixture.success ? "success" : "pending",
            reference,
            amount: fixture.amount,
            customer: { email: fixture.address },
            currency: "NGN",
            domain: "test",
          },
        });
      };
      const simultaneous = await Promise.all([
        verifyDues(candidate.reference),
        verifyDues(candidate.reference),
      ]);
      const early = renewalPeriod(near.paidUntil, "monthly", date);
      for (const renewal of simultaneous) {
        assert.equal(renewal.period_start, early.start);
        assert.equal(renewal.period_end, early.end);
      }
      await assert.rejects(verifyDues(abandoned.reference));
      const renewedAnnual = await verifyDues(annual.reference);
      assert.equal(renewedAnnual.period_start, date);
      assert.equal(
        renewedAnnual.period_end,
        renewalPeriod(overdue.paidUntil, "annually", date).end,
      );

      const bankReference = "BANK-MEM6-" + suffix;
      const approval = {
        memberId: owing.id,
        plan: "quarterly",
        amount: "2900",
        paidDate: date,
        reference: bankReference,
      };
      assert.equal(
        (
          await call("/api/admin/dues/manual", operator, {
            ...approval,
            confirmed: false,
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await get<MemberDetail>(
            "/api/admin/members/detail?id=" + owing.id,
            root,
          )
        ).amountPaid,
        0,
      );
      assert.equal(
        (
          await call("/api/admin/dues/manual", operator, {
            ...approval,
            confirmed: true,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await call("/api/admin/dues/manual", root, {
            ...approval,
            confirmed: true,
          })
        ).status,
        409,
      );
      const approved = await get<RenewalList>(
        ledger + "?status=SUCCESS&plan=quarterly&search=" + bankReference,
        root,
      );
      assert.equal(approved.total, 1);
      assert.equal(
        approved.renewals[0].externalReference,
        bankReference.toUpperCase(),
      );
      assert.equal(approved.renewals[0].memberId, owing.id);
      assert.equal(
        approved.renewals[0].periodEnd,
        renewalPeriod(null, "quarterly", date).end,
      );
      const funded = await get<MemberDetail>(
        "/api/admin/members/detail?id=" + owing.id,
        root,
      );
      assert.equal(funded.amountPaid, 2900);
      assert.equal(funded.outstanding, 0);
      const earlyProfile = await get<MemberDetail>(
        "/api/admin/members/detail?id=" + near.id,
        root,
      );
      assert.equal(earlyProfile.amountPaid, 2200);
      assert.equal(earlyProfile.pendingPayments, 1);
      assert.equal(earlyProfile.member.paidUntil, early.end);
      assert.equal(
        earlyProfile.dues.find((p) => p.reference === candidate.reference)
          ?.chargedKobo,
        112000,
      );
      assert.equal(
        earlyProfile.dues.find((p) => p.reference === abandoned.reference)
          ?.status,
        "PENDING",
      );
      const jobs = await db
        .prepare("SELECT COUNT(*) AS n FROM email_jobs WHERE dedupe_key=?")
        .bind("dues-receipt:" + candidate.id)
        .first<{ n: number }>();
      assert.equal(jobs?.n, 1);
    } finally {
      globalThis.fetch = realFetch;
      for (const [key, value] of original) await putSetting(key, value);
    }
  },
);
