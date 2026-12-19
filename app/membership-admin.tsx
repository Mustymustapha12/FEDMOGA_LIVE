"use client";
import { useEffect, useState } from "react";
import BulkMemberBadges from "./bulk-member-badges";
import MemberReport from "./member-report";
import { RegistrationView } from "./admin-record-view";
import { defaultSections } from "./form-config";
import { today } from "../server/calendar";
const money = (n: number) => "₦" + Number(n).toLocaleString("en-NG");
async function api(path: string, body?: unknown) {
  const r = await fetch(
    path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const v = await r.json();
  if (!r.ok) throw new Error(v.error || "Request failed");
  return v;
}
export default function MembershipAdmin({
  superAdmin,
  section,
  onNotice,
  form = defaultSections,
}: {
  superAdmin: boolean;
  section: "pending" | "reports" | "settings";
  onNotice: (m: string) => void;
  form?: typeof defaultSections;
}) {
  const [data, setData] = useState<any>(null),
    [busy, setBusy] = useState(false);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  async function refresh() {
    const d = await api("/api/admin/members/state");
    setData(d);
  }
  useEffect(() => {
    refresh().catch((error: Error) => setLoadError(error.message));
  }, []);
  async function action(path: string, body: unknown) {
    setBusy(true);
    try {
      const result = await api(path, body);
      await refresh();
      onNotice(result.message || "Saved successfully");
    } catch (error) {
      onNotice(String(error));
    } finally {
      setBusy(false);
    }
  }
  if (loadError) return <p role="alert">{loadError}</p>;
  if (!data) return <p role="status">Loading membership data…</p>;
  if (section === "reports")
    return (
      <MemberReport rows={data.members} title="Membership reports & export" />
    );
  if (section === "pending")
    return (
      <>
        <h2>Payment started · not completed</h2>
        <p>
          These people entered their name, email and phone but have no confirmed
          registration payment. Reminders use their original checkout link and
          verify payment first.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Reference</th>
                <th>Fee</th>
                <th>Started</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {data.pending.map((p: any) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.email}</td>
                  <td>{p.phone}</td>
                  <td>{p.reference}</td>
                  <td>{money(p.amount)}</td>
                  <td>{p.date.slice(0, 10)}</td>
                  <td>
                    <button
                      className="secondary"
                      onClick={() => setPaymentId(p.id)}
                    >
                      View entry
                    </button>
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        action("/api/admin/payments/remind", { id: p.id })
                      }
                    >
                      Send payment reminder
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.pending.length && <p>No incomplete checkout payments.</p>}
        </div>
        {paymentId && (
          <RegistrationView
            key={paymentId}
            recordKey={{ paymentId }}
            form={form}
            onClose={() => setPaymentId(null)}
          />
        )}
      </>
    );
  return (
    <>
      <h2>Membership Settings · {data.mode}</h2>
      <div
        className="grid"
        style={{
          gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))",
          marginTop: 24,
        }}
      >
        <section className="card">
          <h3>Dues collection</h3>
          <p>
            {data.config.collecting
              ? "Collecting since " + data.config.startsOn + " (Lagos time)."
              : "Paused. Outstanding dues and payment reminders are suspended."}
          </p>
          {superAdmin && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    data.config.collecting
                      ? "Pause dues collection?"
                      : "Start dues collection today in Lagos?",
                  )
                )
                  void action("/api/admin/members/settings", {
                    collecting: !data.config.collecting,
                  });
              }}
            >
              {data.config.collecting ? "Pause collection" : "Start collection"}
            </button>
          )}
        </section>
        {superAdmin && <BulkMemberBadges />}
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            action("/api/admin/members/settings", Object.fromEntries(f));
          }}
        >
          <h3>Dues configuration</h3>
          {["monthly", "quarterly", "annually"].map((p) => (
            <label key={p}>
              {p} amount (₦)
              <input
                name={p}
                type="number"
                min={0}
                max={10000000}
                required
                defaultValue={data.config.prices[p]}
              />
            </label>
          ))}
          <label>
            Overdue grace days
            <input
              name="graceDays"
              type="number"
              min={0}
              max={90}
              required
              defaultValue={data.config.graceDays}
            />
          </label>
          <p>
            Zero disables a plan. After the grace period, an unpaid membership
            becomes inactive. Renewing restores active status.
          </p>
          <button disabled={busy}>Save dues settings</button>
        </form>
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            action("/api/admin/dues/manual", {
              ...Object.fromEntries(f),
              confirmed: f.get("confirmed") === "on",
            });
          }}
        >
          <h3>Approve bank-transfer dues</h3>
          <label>
            Member
            <select name="memberId" required>
              <option value="">Choose member</option>
              {data.members
                .filter((m: any) => m.enabled)
                .map((m: any) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.email}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Plan
            <select name="plan">
              {["monthly", "quarterly", "annually"].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label>
            Amount received (₦)
            <input name="amount" type="number" min={1} step="0.01" required />
          </label>
          <label>
            Payment date
            <input name="paidDate" type="date" required max={today()} />
          </label>
          <label>
            Unique bank reference
            <input name="reference" required minLength={3} maxLength={100} />
          </label>
          <label>
            <input type="checkbox" name="confirmed" required /> I checked the
            bank records and confirm payment was received.
          </label>
          <button disabled={busy || !data.config.collecting}>
            Approve dues and renew
          </button>
        </form>
        {superAdmin && (
          <div className="card">
            <h3>Accounts for existing registrations</h3>
            <p>
              {data.unmigrated} registration records are not directly linked to
              an account. Accounts are matched by email and test/live mode;
              duplicate emails are flagged for review.
            </p>
            <button
              disabled={busy}
              onClick={() => action("/api/admin/members/migrate", {})}
            >
              Create accounts for existing registrations
            </button>
            <p>
              Run again for batches above 100. Members do not register or pay
              the registration fee again. Account activation emails are queued.
            </p>
          </div>
        )}
        <div className="card">
          <h3>Email delivery</h3>
          <p>
            Send up to five queued emails now, including emails waiting for a
            scheduled retry.
          </p>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => action("/api/admin/email/process", {})}
          >
            Send next 5 unsent emails now
          </button>
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              action("/api/admin/email/process", { retryFailed: true })
            }
          >
            Retry failed emails now
          </button>
          <p>
            {data.mail.map((m: any) => m.status + ": " + m.total).join(" · ")}
          </p>
          <p>
            Configure the scheduled email job in the deployment guide for
            automatic receipts and reminders.
          </p>
        </div>
      </div>
    </>
  );
}
