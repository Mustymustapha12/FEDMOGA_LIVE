"use client";
import { useEffect, useState } from "react";
import ManualPayments from "./manual-payments";
import MembershipAdmin from "./membership-admin";
import MemberManagement, { type MemberCohort } from "./member-management";
import AdminDashboard from "./dashboard";
import PublicHeader from "./public-header";
import EmailAnalysis from "./email-analysis";
import AdminNavigation from "./admin-navigation";
import MemberAccounts, { DeactivateAccountButton } from "./account-management";
import SmtpAdmin from "./smtp-admin";
import MemberReport from "./member-report";
import { reportSequence } from "./report-data";
import { MemberView, RegistrationView } from "./admin-record-view";
import RecordPagination from "./record-pagination";
import RecycleBin, { DeleteEntryButton } from "./recycle-bin";
import AdminReports from "./admin-reports";
import { DuesReminderButton } from "./dues-reminders";
import DuplicateReviewPanel from "./duplicate-review";
import {
  normalizeRegistrationEmail,
  normalizeRegistrationPhone,
} from "./registration-identity";
type Field = { id: string; label: string; type: string; required: boolean };
type Section = { title: string; fields: Field[] };
type Payment = {
  source: string;
  externalReference?: string;
  approvedBy?: string;
  paidAt?: string;
  reference: string;
  mode: string;
  id: string;
  name: string;
  email: string;
  phone: string;
  amount: number;
  status: string;
  date: string;
  completed: number;
};
type Registration = {
  mode: string;
  id: string;
  number: string;
  paymentId: string;
  answers: string;
  date: string;
  name: string;
  email: string;
  phone: string;
  amount: number;
};
type Admin = {
  id: string;
  email: string;
  role: "ADMIN" | "SUPER_ADMIN";
  active: number;
  createdAt: string;
};
type State = {
  admin: Admin;
  payments: Payment[];
  registrations: Registration[];
  admins: Admin[];
  fee: number;
  paystackTestPublicKey: string;
  paystackLivePublicKey: string;
  testSecretSaved: boolean;
  liveSecretSaved: boolean;
  paystackMode: string;
  liveAllowed: boolean;
};
import { defaultSections as defaults } from "./form-config";
const money = (v: number) => "₦" + Number(v).toLocaleString("en-NG");
async function api(path: string, body?: unknown, method = "POST") {
  const res = await fetch(
    path,
    body
      ? {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const result: any = await res.json();
  if (!res.ok) throw Error(result.error || "Request failed");
  return result;
}
export default function Portal({ adminPage = false }: { adminPage?: boolean }) {
  const [view, setView] = useState(adminPage ? "admin" : "home"),
    [tab, setTab] = useState("dashboard"),
    [fee, setFee] = useState<number | null>(null),
    [form, setForm] = useState<Section[]>(defaults),
    [payer, setPayer] = useState({ name: "", email: "", phone: "" }),
    [paymentId, setPaymentId] = useState(""),
    [registrationNumber, setRegistrationNumber] = useState(""),
    [state, setState] = useState<State | null>(null),
    [recordKey, setRecordKey] = useState<
      { registrationId: string } | { paymentId: string } | null
    >(null),
    [notice, updateNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [mode, setMode] = useState("test"),
    [checkoutReady, setCheckoutReady] = useState(false),
    [continuationToken, setContinuationToken] = useState(""),
    [loginState, setLoginState] = useState("");
  const [reportMember, setReportMember] = useState<string | null>(null);
  const [memberCohort, setMemberCohort] = useState<MemberCohort>("all");
  const [adminOrder, setAdminOrder] = useState("asc");
  const [requestedAdminPage, setAdminPage] = useState(1);
  const [adminPageSize, setAdminPageSize] = useState(25);
  const visibleAdminPage = Math.min(
    requestedAdminPage,
    Math.max(1, Math.ceil((state?.admins.length ?? 0) / adminPageSize)),
  );
  const adminOffset = (visibleAdminPage - 1) * adminPageSize;
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [completionBadge, setCompletionBadge] = useState("");
  const [noticeKind, setNoticeKind] = useState<
    "danger" | "success" | "warning" | "info"
  >("info");
  function setNotice(message: string) {
    updateNotice(message);
    setNoticeKind(
      /verifying|loading/i.test(message)
        ? "info"
        : /pending|still processing|please wait|not confirmed/i.test(message)
          ? "warning"
          : /^Error:|failed|unavailable|expired|could not|cannot|not configured|missing/i.test(
                message,
              )
            ? "danger"
            : /try again|already been used/i.test(message)
              ? "warning"
              : "success",
    );
  }
  useEffect(() => {
    if (notice)
      document
        .getElementById("feedback-alert")
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [notice]);
  useEffect(() => {
    const announce = (event: Event) =>
      setNotice((event as CustomEvent<string>).detail);
    window.addEventListener("fedmoga:notice", announce);
    return () => window.removeEventListener("fedmoga:notice", announce);
  }, []);
  useEffect(() => {
    if (adminPage) openAdmin();
  }, [adminPage]);
  useEffect(() => {
    api("/api/config")
      .then((v) => {
        setFee(v.fee);
        setMode(v.mode);
        setCheckoutReady(v.checkoutReady);
        if (v.form?.sections) setForm(v.form.sections as Section[]);
      })
      .catch(() => setNotice("Configuration is temporarily unavailable"));
    const params = new URLSearchParams(location.search);
    const token = params.get("continue");
    if (params.has("payment") || params.has("reference")) setRecoveryOpen(true);
    if (params.get("payment") === "unverified")
      setNotice(
        "Payment verification is pending. Enter your payment email and reference below to verify and continue.",
      );
    if (params.get("payment") === "checkout-unpaid")
      setNotice(
        "Paystack confirmed this attempt was unpaid. Enter your payment email and reference below and select Check payment and continue to release it.",
      );
    if (params.get("payment") === "verification-pending")
      setNotice(
        "Payment status is still being checked. Use your payment email and reference to check again before paying.",
      );
    if (params.get("payment") === "reminder-expired")
      setNotice(
        "This payment reminder is invalid or has expired. If you have paid, use your email and original reference to verify below. Otherwise, contact FEDMOGA for help with your checkout.",
      );
    if (params.get("payment") === "checkout-unavailable")
      setNotice(
        "This checkout link is unavailable. If you have paid, verify using your original payment reference below. Otherwise, contact FEDMOGA to check the old attempt before paying again.",
      );
    if (params.get("payment") === "complete")
      setNotice(
        "This payment has already been used to complete a registration.",
      );
    if (token) {
      openRegistration(token).catch(() =>
        setNotice("That payment link has expired or was used"),
      );
    } else if (
      params.get("payment") === "unverified" ||
      params.get("reference") ||
      params.get("trxref")
    ) {
      let stored: { email?: string; reference?: string } = {};
      try {
        stored = JSON.parse(sessionStorage.getItem("fedmogaCheckout") || "{}");
      } catch {}
      const reference =
        params.get("reference") || params.get("trxref") || stored.reference;
      if (stored.email && reference === stored.reference) {
        setBusy(true);
        setNotice("Verifying payment…");
        (async () => {
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const result = await api("/api/paystack/recover", {
                email: stored.email,
                reference,
              });
              if (result.checkoutReleased) {
                setRecoveryOpen(false);
                setNotice(result.message);
                return;
              }
              if (result.registrationComplete) {
                setNotice(
                  "Payment verified. Your registration is already complete. Sign in to your member account.",
                );
                return;
              }
              await openRegistration(result.token);
              return;
            } catch {
              if (attempt < 2)
                await new Promise((resolve) => setTimeout(resolve, 2000));
            }
          }
          setNotice(
            "Automatic verification could not finish. Enter your payment email and reference below to try again. Do not pay again.",
          );
        })().finally(() => setBusy(false));
      }
    }
  }, []);
  async function openRegistration(token: string) {
    const p = await api("/api/paystack/continue", { token });
    setContinuationToken(token);
    setPaymentId(p.id);
    setPayer({ name: p.name, email: p.email, phone: p.phone });
    setNotice("");
    setView("register");
    sessionStorage.removeItem("fedmogaCheckout");
    history.replaceState(null, "", location.pathname);
  }
  async function openAdmin() {
    setView("admin");
    setNotice("");
    setLoginState("loading");
    try {
      const v = await api("/api/admin/state");
      setState(v as State);
      setFee(v.fee);
      setLoginState("ready");
    } catch (e) {
      setLoginState(String(e));
      location.replace("/login");
    }
  }
  async function begin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      if (!checkoutReady)
        throw Error("Checkout is not configured. Please contact FEDMOGA.");
      const email = normalizeRegistrationEmail(payer.email);
      const phone = payer.phone.trim();
      if (!normalizeRegistrationPhone(phone))
        throw Error(
          "Enter a valid telephone number, including the area or country code.",
        );
      const result = await api("/api/paystack/initialize", {
        ...payer,
        email,
        phone,
      });
      sessionStorage.setItem(
        "fedmogaCheckout",
        JSON.stringify({ email, reference: result.reference }),
      );
      window.location.assign(result.authorizationUrl);
    } catch (e) {
      const message = String(e);
      if (
        /checkout may already exist|payment may already be recorded/i.test(
          message,
        )
      )
        setRecoveryOpen(true);
      setNotice(message);
    } finally {
      setBusy(false);
    }
  }
  async function submitRegistration(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setNotice("");
    const fd = new FormData(e.currentTarget),
      answers: Record<string, string | boolean> = {};
    for (const section of form)
      for (const f of section.fields)
        answers[f.id] =
          f.type === "checkbox" ? fd.has(f.id) : String(fd.get(f.id) || "");
    try {
      const result = await api("/api/register", {
        paymentId,
        answers,
        token: continuationToken,
      });
      setRegistrationNumber(result.number);
      setCompletionBadge(result.badgeUrl || "");
      if (result.badgeSent === false)
        setNotice(
          "Your registration is complete. If the badge email does not arrive, sign in to download your badge or contact FEDMOGA.",
        );
      setView("complete");
    } catch (e) {
      setNotice(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    const result = await api("/api/admin/state");
    setState(result as State);
    setFee(result.fee);
    setMode(result.paystackMode);
    setCheckoutReady(
      result.paystackMode === "live"
        ? result.liveSecretSaved
        : result.testSecretSaved,
    );
  }
  async function saveSettings(kind: string, payload: object) {
    setNotice("");
    try {
      await api("/api/admin/settings", { kind, ...payload });
      await refresh();
      setNotice("Saved successfully");
    } catch (e) {
      setNotice(String(e));
    }
  }
  async function createAdmin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const element = e.currentTarget,
      f = new FormData(element);
    try {
      await api("/api/admin/users", {
        email: f.get("email"),
        role: f.get("role"),
        password: f.get("password"),
      });
      await refresh();
      element.reset();
      setNotice(
        "Admin created. Share the initial password securely; they can change it after signing in.",
      );
    } catch (e) {
      setNotice(String(e));
    }
  }
  async function signOut() {
    try {
      await api("/api/auth/logout", {});
      setState(null);
      setLoginState("");
      location.assign("/login");
    } catch (e) {
      setNotice(String(e));
    }
  }
  async function changePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api("/api/auth/password", {
        currentPassword: f.get("currentPassword"),
        newPassword: f.get("newPassword"),
      });
      setState(null);
      setLoginState("");
      setNotice("Password changed. Please sign in again.");
      location.assign("/login");
    } catch (e) {
      setNotice(String(e));
    }
  }
  async function resetPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const element = e.currentTarget,
      f = new FormData(element),
      a = state?.admins.find((a) => a.id === f.get("id"));
    if (!a) return;
    try {
      await api(
        "/api/admin/users",
        {
          id: a.id,
          role: a.role,
          active: !!a.active,
          password: f.get("password"),
        },
        "PATCH",
      );
      element.reset();
      if (a.id === state?.admin.id) {
        setState(null);
        setLoginState("");
        setNotice("Password reset. Please sign in again.");
        return;
      }
      await refresh();
      setNotice("Password reset. Previous sessions have been revoked.");
    } catch (e) {
      setNotice(String(e));
    }
  }
  async function requestCheckoutLink(email: string) {
    setBusy(true);
    try {
      setNotice(
        (
          await api("/api/paystack/recover", {
            action: "email-checkout",
            email,
          })
        ).message,
      );
    } catch (error) {
      setNotice(String(error));
    } finally {
      setBusy(false);
    }
  }
  async function recover(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setNotice("Verifying payment…");
    try {
      if (
        (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
        "email-checkout"
      ) {
        await requestCheckoutLink(String(f.get("email") || ""));
        return;
      }
      const result = await api("/api/paystack/recover", {
        email: f.get("email"),
        reference: String(f.get("reference") || "").trim(),
      });
      if (result.checkoutReleased) {
        setRecoveryOpen(false);
        setNotice(result.message);
        return;
      }
      if (result.registrationComplete) {
        setNotice(
          "Payment verified. Your registration is already complete. Sign in to your member account.",
        );
        return;
      }
      await openRegistration(result.token);
    } catch (e) {
      setNotice(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function changeAdmin(a: Admin, role: string, active: boolean) {
    try {
      await api("/api/admin/users", { id: a.id, role, active }, "PATCH");
      if (a.id === state?.admin.id) {
        setState(null);
        setLoginState("");
        setNotice("Account updated. Please sign in again.");
        return;
      }
      await refresh();
      setNotice("Admin updated");
    } catch (e) {
      setNotice(String(e));
    }
  }
  function setField(si: number, fi: number, patch: Partial<Field>) {
    setForm((prev) =>
      prev.map((s, i) =>
        i === si
          ? {
              ...s,
              fields: s.fields.map((f, j) =>
                j === fi ? { ...f, ...patch } : f,
              ),
            }
          : s,
      ),
    );
  }
  function removeField(si: number, fi: number) {
    setForm((prev) =>
      prev.map((s, i) =>
        i === si ? { ...s, fields: s.fields.filter((_, j) => j !== fi) } : s,
      ),
    );
  }
  function addField(si: number, type = "text") {
    setForm((prev) =>
      prev.map((s, i) =>
        i === si
          ? {
              ...s,
              fields: [
                ...s.fields,
                {
                  id: "custom" + Date.now(),
                  label: "New field",
                  type,
                  required: false,
                },
              ],
            }
          : s,
      ),
    );
  }
  return (
    <>
      <div className="banner">
        {mode === "test"
          ? "PAYSTACK TEST MODE · Test transactions only"
          : "FEDMOGA MEMBERSHIP REGISTRATION"}
      </div>
      <PublicHeader signedIn={adminPage && !!state} />
      <div className={adminPage && state ? "app-shell" : "public-shell"}>
        {adminPage && state && (
          <AdminNavigation
            superAdmin={state?.admin.role === "SUPER_ADMIN"}
            tab={tab}
            onSelect={(key) => {
              setTab(key);
              if (key === "memberships") setMemberCohort("all");
              setRecordKey(null);
              setNotice("");
            }}
            onSignOut={signOut}
          />
        )}
        <main className="wrap">
          <div
            className="feedback-region"
            aria-live="polite"
            aria-atomic="true"
          >
            {notice && (
              <div
                id="feedback-alert"
                className={`alert alert-${noticeKind}`}
                role={noticeKind === "danger" ? "alert" : "status"}
              >
                <span className="alert-icon" aria-hidden="true">
                  {noticeKind === "danger"
                    ? "!"
                    : noticeKind === "success"
                      ? "✓"
                      : noticeKind === "warning"
                        ? "⚠"
                        : "i"}
                </span>
                <div>
                  <strong>
                    {noticeKind === "danger"
                      ? "Action needed"
                      : noticeKind === "success"
                        ? "Success"
                        : noticeKind === "warning"
                          ? "Please check"
                          : "Please wait"}
                  </strong>
                  <p>{notice.replace(/^Error:\s*/, "")}</p>
                </div>
                <button
                  type="button"
                  className="alert-close"
                  aria-label="Dismiss message"
                  onClick={() => setNotice("")}
                >
                  ×
                </button>
              </div>
            )}
          </div>

          {view === "home" && (
            <div className="hero">
              <div className="intro">
                <span className="eyebrow">
                  Federal Government Girls College Minjibir Old Girls
                  Association
                </span>
                <h1>Stay connected to the women who shared your journey.</h1>
                <p>
                  Join the FGGC Minjibir Alumni community to strengthen our
                  membership database, stay in touch, and support the activities
                  and development of the association.
                </p>
                <p>
                  Please complete your details accurately. Payment is verified
                  before the registration form becomes available.
                </p>
                <div className="feature">
                  ✓ &nbsp; Payment → Registration → Confirmation
                </div>
              </div>
              <div className="card">
                <div className="steps">
                  <b>1 Payment</b> → 2 Registration → 3 Complete
                </div>
                <h2>Membership registration</h2>
                <div className="fee">
                  <small>
                    Registration fee {mode === "test" ? "(test mode)" : ""}
                  </small>
                  <strong>
                    {fee === null ? "Loading registration fee…" : money(fee)}
                  </strong>
                </div>
                <form onSubmit={begin}>
                  <label htmlFor="payer-name">Full name</label>
                  <input
                    id="payer-name"
                    required
                    value={payer.name}
                    onChange={(e) =>
                      setPayer({ ...payer, name: e.target.value })
                    }
                  />
                  <label htmlFor="payer-email">Email address</label>
                  <input
                    id="payer-email"
                    required
                    type="email"
                    value={payer.email}
                    onChange={(e) =>
                      setPayer({ ...payer, email: e.target.value })
                    }
                  />
                  <label htmlFor="payer-phone">Phone number</label>
                  <input
                    id="payer-phone"
                    required
                    type="tel"
                    maxLength={30}
                    autoComplete="tel"
                    value={payer.phone}
                    onChange={(e) =>
                      setPayer({ ...payer, phone: e.target.value })
                    }
                  />
                  <button
                    className="primary wide"
                    disabled={busy || !checkoutReady || fee === null}
                  >
                    {mode === "test"
                      ? "Pay with Paystack test"
                      : "Pay with Paystack"}
                  </button>
                </form>
                <p className="notice">
                  {fee === null
                    ? "Checking payment availability…"
                    : !checkoutReady
                      ? "Checkout is not configured yet. Contact FEDMOGA."
                      : mode === "test"
                        ? "Paystack test checkout does not collect real money."
                        : "Payment is processed securely by Paystack."}
                </p>
                <details
                  open={recoveryOpen}
                  onToggle={(event) =>
                    setRecoveryOpen(event.currentTarget.open)
                  }
                >
                  <summary>
                    Already started? Resume payment or finish registration
                  </summary>
                  <form onSubmit={recover}>
                    <label htmlFor="recover-email">Payment email</label>
                    <input
                      id="recover-email"
                      defaultValue={payer.email}
                      name="email"
                      type="email"
                      required
                    />
                    <label htmlFor="recover-reference">
                      Paystack reference
                    </label>
                    <input
                      id="recover-reference"
                      name="reference"
                      required
                      placeholder="FEDMOGA-…"
                    />
                    <button className="secondary" disabled={busy}>
                      {busy ? "Checking…" : "Check payment and continue"}
                    </button>
                    <button
                      value="email-checkout"
                      formNoValidate
                      className="secondary"
                      disabled={busy}
                    >
                      Email my checkout link
                    </button>
                  </form>
                </details>
              </div>
            </div>
          )}
          {view === "register" && (
            <div className="card" style={{ maxWidth: 760, margin: "auto" }}>
              <div className="steps">
                1 Payment → <b>2 Registration</b> → 3 Complete
              </div>
              <h1>Complete your registration</h1>
              <p className="success">Payment verified</p>
              <p id="payment-identity-note">
                Your name, email and phone are taken from your verified payment
                and cannot be edited here.
              </p>
              <form onSubmit={submitRegistration}>
                {form.map((s, si) => (
                  <section className="section" key={si}>
                    <h2>{s.title}</h2>
                    {s.fields.map((f) => (
                      <div key={f.id}>
                        <label htmlFor={"f-" + f.id}>{f.label}</label>
                        {f.type === "textarea" ? (
                          <textarea
                            id={"f-" + f.id}
                            name={f.id}
                            required={f.required}
                          />
                        ) : (
                          <input
                            id={"f-" + f.id}
                            name={f.id}
                            type={f.type}
                            required={f.required}
                            readOnly={["fullName", "email", "phone"].includes(
                              f.id,
                            )}
                            aria-describedby={
                              ["fullName", "email", "phone"].includes(f.id)
                                ? "payment-identity-note"
                                : undefined
                            }
                            defaultValue={
                              f.id === "fullName"
                                ? payer.name
                                : f.id === "email"
                                  ? payer.email
                                  : f.id === "phone"
                                    ? payer.phone
                                    : undefined
                            }
                          />
                        )}
                      </div>
                    ))}
                  </section>
                ))}
                <button className="primary" disabled={busy}>
                  Complete registration
                </button>
              </form>
            </div>
          )}
          {view === "complete" && (
            <div className="card" style={{ maxWidth: 680, margin: "auto" }}>
              <div className="steps">
                1 Payment → 2 Registration → <b>3 Complete</b>
              </div>
              <h1>Registration complete</h1>
              <p>
                Your member account is ready. Check your email to verify it and
                set your password, then <a href="/member">sign in</a> to pay
                dues. You can also request an activation link from the member
                sign-in page.
              </p>
              <p>
                Your registration number is{" "}
                <strong>{registrationNumber}</strong>.
              </p>
              {completionBadge && (
                <section>
                  <h2>Your membership badge</h2>
                  <iframe
                    title="Your printable FEDMOGA badge"
                    src={completionBadge}
                    referrerPolicy="no-referrer"
                    style={{ width: "100%", height: 480, border: 0 }}
                  />
                  <a
                    href={completionBadge}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open or print badge
                  </a>
                </section>
              )}
              <p className="notice">
                Please save your registration number. Your membership entry has
                been recorded.
              </p>
              <button className="primary" onClick={() => setView("home")}>
                Return to home
              </button>
            </div>
          )}
          {view === "admin" && (
            <>
              <span className="eyebrow">FEDMOGA · Administration</span>
              <h1>Membership overview</h1>
              {loginState !== "ready" ? (
                <div className="card">
                  <p>Loading your dashboard…</p>
                  <a href="/login">Sign In</a>
                </div>
              ) : (
                state && (
                  <>
                    <p className="notice">
                      Signed in as {state.admin.email} ({state.admin.role}).
                      Checkout mode: {state.paystackMode}.{" "}
                      <button className="secondary" onClick={signOut}>
                        Sign out
                      </button>
                    </p>
                    {tab === "dashboard" && (
                      <>
                        <h1>Dashboard</h1>
                        <div className="grid">
                          {[
                            ["Registrations", state.registrations.length],
                            ["Payments", state.payments.length],
                            [
                              "Paid but incomplete",
                              state.payments.filter(
                                (p) => p.status === "SUCCESS" && !p.completed,
                              ).length,
                            ],
                            [
                              "Verified revenue",
                              money(
                                state.payments
                                  .filter((p) => p.status === "SUCCESS")
                                  .reduce((sum, p) => sum + p.amount, 0),
                              ),
                            ],
                          ].map(([label, value]) => (
                            <div className="metric" key={label}>
                              <small>{label}</small>
                              <strong>{value}</strong>
                            </div>
                          ))}
                        </div>
                        <AdminDashboard />
                      </>
                    )}
                    {(tab === "registrationReports" || tab === "payments") && (
                      <div
                        className="button-row"
                        aria-label="Registration reports"
                      >
                        <button
                          className="secondary"
                          aria-pressed={tab === "registrationReports"}
                          onClick={() => setTab("registrationReports")}
                        >
                          Registration reports
                        </button>
                        <button
                          className="secondary"
                          aria-pressed={tab === "payments"}
                          onClick={() => setTab("payments")}
                        >
                          Payment history
                        </button>
                      </div>
                    )}
                    {[
                      "reports",
                      "registrationReports",
                      "payments",
                      "registrations",
                      "incomplete",
                    ].includes(tab) && (
                      <AdminReports
                        superAdmin={state.admin.role === "SUPER_ADMIN"}
                        onArchived={() =>
                          void refresh().catch((error) =>
                            setNotice(String(error)),
                          )
                        }
                        key={tab}
                        kind={
                          tab === "reports"
                            ? "members"
                            : tab === "payments"
                              ? "payments"
                              : "registrations"
                        }
                        mode={state.paystackMode}
                        workspace={
                          tab === "registrations"
                            ? "all"
                            : tab === "incomplete"
                              ? "incomplete"
                              : undefined
                        }
                        onManual={() => setTab("manual")}
                        onRegistration={setRecordKey}
                        onMember={setReportMember}
                        onDelete={
                          state.admin.role === "SUPER_ADMIN"
                            ? async (id) => {
                                const confirmation = window.prompt(
                                  "This permanently deletes the selected practice payment and its registration. Type DELETE MANUAL TEST ENTRY to confirm.",
                                );
                                if (confirmation !== "DELETE MANUAL TEST ENTRY")
                                  return false;
                                try {
                                  const result = await api(
                                    "/api/admin/payments/delete-manual-test",
                                    { id, confirmation },
                                  );
                                  await refresh();
                                  setNotice(result.message);
                                  return true;
                                } catch (error) {
                                  setNotice(String(error));
                                  return false;
                                }
                              }
                            : undefined
                        }
                      />
                    )}
                    {reportMember && (
                      <MemberView
                        key={reportMember}
                        id={reportMember}
                        form={form}
                        revision={0}
                        onClose={() => setReportMember(null)}
                        actions={(member) => (
                          <DuesReminderButton
                            target={{ memberId: member.id }}
                          />
                        )}
                      />
                    )}
                    {tab === "emailAnalysis" &&
                      state.admin.role === "SUPER_ADMIN" && <EmailAnalysis />}
                    {tab === "membershipSettings" && (
                      <MembershipAdmin
                        key="membership-settings"
                        superAdmin={state.admin.role === "SUPER_ADMIN"}
                        section="settings"
                        onNotice={setNotice}
                      />
                    )}
                    {tab === "registrationReports" && (
                      <details className="card">
                        <summary>Submitted form reports and export</summary>
                        <MemberReport
                          rows={state.registrations}
                          title="Submitted registration forms"
                          onView={(r) => setRecordKey({ registrationId: r.id })}
                          renderActions={(r) => (
                            <DeleteEntryButton
                              kind="registration"
                              id={r.id}
                              label={r.id}
                              onArchived={() =>
                                void refresh().catch((error) =>
                                  setNotice(String(error)),
                                )
                              }
                            />
                          )}
                        />
                      </details>
                    )}
                    {tab === "duplicateReview" && (
                      <DuplicateReviewPanel
                        initialMode={state.paystackMode}
                        labels={Object.fromEntries(
                          form.flatMap((section) =>
                            section.fields.map((field) => [
                              field.id,
                              field.label,
                            ]),
                          ),
                        )}
                        onView={setRecordKey}
                      />
                    )}
                    {recordKey && (
                      <RegistrationView
                        key={Object.values(recordKey)[0]}
                        recordKey={recordKey}
                        form={form}
                        onClose={() => setRecordKey(null)}
                        onRelatedPayment={(paymentId) =>
                          setRecordKey({ paymentId })
                        }
                        onRelatedMember={(id) => {
                          setRecordKey(null);
                          setReportMember(id);
                        }}
                        onDelete={
                          state.admin.role === "SUPER_ADMIN"
                            ? async (id) => {
                                const result = await api(
                                  "/api/admin/test-data/clear",
                                  {
                                    confirmation: "DELETE TEST DATA",
                                    registrationId: id,
                                  },
                                );
                                setRecordKey(null);
                                await refresh();
                                setNotice(result.message);
                              }
                            : undefined
                        }
                      />
                    )}
                    {(tab === "memberships" || tab === "duesRenewals") && (
                      <MemberManagement
                        key={tab + memberCohort}
                        section={tab === "memberships" ? "members" : "renewals"}
                        initialCohort={memberCohort}
                        form={form}
                        superAdmin={state.admin.role === "SUPER_ADMIN"}
                        openMembers={(cohort) => {
                          setMemberCohort(cohort);
                          setTab("memberships");
                        }}
                        openSettings={() => setTab("membershipSettings")}
                      />
                    )}
                    {tab === "manual" && (
                      <ManualPayments
                        superAdmin={state.admin.role === "SUPER_ADMIN"}
                        defaultMode={state.paystackMode}
                        onNotice={setNotice}
                        onRefresh={refresh}
                        onRegistration={setRecordKey}
                      />
                    )}
                    {tab === "settings" && (
                      <div
                        className="grid"
                        style={{
                          gridTemplateColumns:
                            "repeat(auto-fit,minmax(300px,1fr))",
                        }}
                      >
                        {state.admin.role === "SUPER_ADMIN" && (
                          <>
                            <SmtpAdmin />
                            <form
                              className="card"
                              onSubmit={async (e) => {
                                e.preventDefault();
                                const values = new FormData(e.currentTarget);
                                if (
                                  !window.confirm(
                                    "Permanently delete ALL test payments and registrations? This cannot be undone.",
                                  )
                                )
                                  return;
                                try {
                                  const result = await api(
                                    "/api/admin/test-data/clear",
                                    {
                                      confirmation: values.get("confirmation"),
                                    },
                                  );
                                  setRecordKey(null);
                                  await refresh();
                                  setNotice(result.message);
                                } catch (error) {
                                  setNotice(
                                    "Error: " + (error as Error).message,
                                  );
                                }
                              }}
                            >
                              <h2>Clear test data</h2>
                              <p>
                                Permanently remove test-mode registrations and
                                payments, including unused registration links.
                                Live records, admin accounts, settings and audit
                                history are retained.
                              </p>
                              <label>
                                Type DELETE TEST DATA to confirm
                                <input
                                  name="confirmation"
                                  required
                                  pattern="DELETE TEST DATA"
                                  autoComplete="off"
                                />
                              </label>
                              <button>Delete all test data</button>
                            </form>
                          </>
                        )}
                        <form
                          className="card"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const v = new FormData(e.currentTarget);
                            saveSettings("fee", { fee: Number(v.get("fee")) });
                          }}
                        >
                          <h2>Membership fee</h2>
                          <label htmlFor="fee">Amount in naira</label>
                          <input
                            id="fee"
                            name="fee"
                            type="number"
                            min="1"
                            defaultValue={state.fee}
                          />
                          <button className="primary">Save fee</button>
                        </form>
                        {state.admin.role === "SUPER_ADMIN" && (
                          <div className="card">
                            <h2>Paystack credentials</h2>
                            <p>
                              Keys stay on the server. Test and live credentials
                              are stored separately. Enable live checkout only
                              after completing your payment tests.
                            </p>
                            {(["test", "live"] as const).map((m) => (
                              <form
                                key={m}
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const v = new FormData(e.currentTarget);
                                  saveSettings("paystack", {
                                    mode: m,
                                    publicKey: v.get("publicKey"),
                                    secretKey: v.get("secretKey"),
                                    activate: v.get("activate") === "on",
                                  });
                                  (
                                    e.currentTarget.elements.namedItem(
                                      "secretKey",
                                    ) as HTMLInputElement
                                  ).value = "";
                                }}
                              >
                                <h3>
                                  {m === "test" ? "Test keys" : "Live keys"}
                                </h3>
                                <label htmlFor={m + "Public"}>Public key</label>
                                <input
                                  id={m + "Public"}
                                  name="publicKey"
                                  autoComplete="off"
                                  defaultValue={
                                    m === "test"
                                      ? state.paystackTestPublicKey
                                      : state.paystackLivePublicKey
                                  }
                                  placeholder={"pk_" + m + "_…"}
                                />
                                <label htmlFor={m + "Secret"}>
                                  Secret key{" "}
                                  {(
                                    m === "test"
                                      ? state.testSecretSaved
                                      : state.liveSecretSaved
                                  )
                                    ? "(saved; enter to replace)"
                                    : ""}
                                </label>
                                <input
                                  id={m + "Secret"}
                                  name="secretKey"
                                  type="password"
                                  autoComplete="new-password"
                                  placeholder={"sk_" + m + "_…"}
                                />
                                <label>
                                  <input
                                    type="checkbox"
                                    name="activate"
                                    disabled={
                                      m === "live" && !state.liveAllowed
                                    }
                                  />{" "}
                                  Activate {m} checkout
                                </label>
                                <button className="primary">
                                  Save {m} keys
                                </button>
                              </form>
                            ))}
                            <p className="notice">
                              Current checkout: {state.paystackMode}. Live
                              activation requires HTTPS, email configuration,
                              completed payment tests and
                              ALLOW_LIVE_PAYMENTS=true in Hostinger.
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                    {tab === "recycleBin" && (
                      <RecycleBin
                        superAdmin={state.admin.role === "SUPER_ADMIN"}
                        onRestored={() =>
                          void refresh().catch((error) =>
                            setNotice(String(error)),
                          )
                        }
                      />
                    )}
                    {tab === "users" && (
                      <MemberAccounts actorEmail={state.admin.email} />
                    )}
                    {tab === "users" && state.admin.role === "SUPER_ADMIN" && (
                      <>
                        <div className="card">
                          <h2>Create admin</h2>
                          <form
                            onSubmit={createAdmin}
                            className="button-row"
                            style={{ alignItems: "end" }}
                          >
                            <div>
                              <label htmlFor="new-email">Email</label>
                              <input
                                id="new-email"
                                name="email"
                                type="email"
                                required
                              />
                            </div>
                            <div>
                              <label htmlFor="new-password">
                                Initial password
                              </label>
                              <input
                                id="new-password"
                                name="password"
                                type="password"
                                autoComplete="new-password"
                                required
                                minLength={12}
                                maxLength={128}
                              />
                            </div>
                            <div>
                              <label htmlFor="new-role">Role</label>
                              <select id="new-role" name="role">
                                <option value="ADMIN">Admin</option>
                                <option value="SUPER_ADMIN">Super Admin</option>
                              </select>
                            </div>
                            <button className="primary">Create user</button>
                          </form>
                          <p className="notice">
                            Only Super Admins can create users. New users sign
                            in with the email and password you assign.
                          </p>
                        </div>
                        <form
                          className="card"
                          onSubmit={resetPassword}
                          style={{ marginTop: 20 }}
                        >
                          <h2>Reset admin password</h2>
                          <label>Admin</label>
                          <select name="id">
                            {state.admins.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.email}
                              </option>
                            ))}
                          </select>
                          <label>New password</label>
                          <input
                            name="password"
                            type="password"
                            autoComplete="new-password"
                            minLength={12}
                            maxLength={128}
                            required
                          />
                          <button className="primary">Reset password</button>
                        </form>
                        <label>
                          Sort order
                          <select
                            value={adminOrder}
                            onChange={(event) => {
                              setAdminPage(1);
                              setAdminOrder(event.target.value);
                            }}
                          >
                            <option value="asc">Ascending</option>
                            <option value="desc">Descending</option>
                          </select>
                        </label>
                        <RecordPagination
                          page={visibleAdminPage}
                          size={adminPageSize}
                          total={state.admins.length}
                          onPage={setAdminPage}
                          onSize={(size) => {
                            setAdminPage(1);
                            setAdminPageSize(size);
                          }}
                        />
                        <div
                          className="table-wrap record-scroll"
                          role="region"
                          tabIndex={0}
                          aria-label="Administrator accounts"
                          style={{ marginTop: 20 }}
                        >
                          <table className="membership-table">
                            <thead>
                              <tr>
                                <th className="serial-number" scope="col">
                                  S/N
                                </th>
                                <th>Email</th>
                                <th>Role</th>
                                <th>Status</th>
                                <th>Controls</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(adminOrder === "asc"
                                ? state.admins
                                : [...state.admins].reverse()
                              )
                                .slice(adminOffset)
                                .slice(0, adminPageSize)
                                .map((a, index) => (
                                  <tr key={a.id}>
                                    <td
                                      className="serial-number"
                                      data-label="S/N"
                                    >
                                      {reportSequence(
                                        adminOffset + index,
                                        state.admins.length,
                                        adminOrder,
                                      )}
                                    </td>
                                    <td data-label="Email">{a.email}</td>
                                    <td data-label="Role">{a.role}</td>
                                    <td data-label="Status">
                                      {a.active ? "Active" : "Inactive"}
                                    </td>
                                    <td data-label="Controls">
                                      <div className="button-row">
                                        {a.id !== state.admin.id && (
                                          <DeleteEntryButton
                                            kind="admin"
                                            id={a.id}
                                            label={a.email}
                                            onArchived={() =>
                                              void refresh().catch((error) =>
                                                setNotice(String(error)),
                                              )
                                            }
                                          />
                                        )}
                                        <button
                                          disabled={a.id === state.admin.id}
                                          className="secondary"
                                          onClick={() =>
                                            changeAdmin(
                                              a,
                                              a.role === "ADMIN"
                                                ? "SUPER_ADMIN"
                                                : "ADMIN",
                                              !!a.active,
                                            )
                                          }
                                        >
                                          Change role
                                        </button>
                                        {a.id !== state.admin.id &&
                                          (a.active ? (
                                            <DeactivateAccountButton
                                              id={a.id}
                                              email={a.email}
                                              role={
                                                a.role === "SUPER_ADMIN"
                                                  ? "Super Admin"
                                                  : "Admin"
                                              }
                                              type="admin"
                                              onSuccess={() => {
                                                setNotice(
                                                  a.email + " was deactivated.",
                                                );
                                                void refresh().catch((error) =>
                                                  setNotice(String(error)),
                                                );
                                              }}
                                            />
                                          ) : (
                                            <button
                                              className="secondary"
                                              onClick={() =>
                                                changeAdmin(a, a.role, true)
                                              }
                                            >
                                              Activate
                                            </button>
                                          ))}
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                    {tab === "account" && (
                      <form className="card" onSubmit={changePassword}>
                        <h2>Change your password</h2>
                        <label>Current password</label>
                        <input
                          name="currentPassword"
                          type="password"
                          autoComplete="current-password"
                          required
                        />
                        <label>New password</label>
                        <input
                          name="newPassword"
                          type="password"
                          autoComplete="new-password"
                          minLength={12}
                          maxLength={128}
                          required
                        />
                        <button className="primary">Change password</button>
                      </form>
                    )}
                    {tab === "builder" && (
                      <div className="card">
                        <h2>Form builder</h2>
                        <p>
                          Edit labels, required fields, or add fields. Publish
                          to use changes for new registrations.
                        </p>
                        {form.map((s, si) => (
                          <section className="section" key={si}>
                            <label>Section name</label>
                            <input
                              value={s.title}
                              onChange={(e) =>
                                setForm(
                                  form.map((section, i) =>
                                    i === si
                                      ? { ...section, title: e.target.value }
                                      : section,
                                  ),
                                )
                              }
                            />
                            {s.fields.map((f, fi) => (
                              <div
                                className="field-editor"
                                key={f.id}
                                draggable
                                onDragStart={(e) =>
                                  e.dataTransfer.setData(
                                    "text/plain",
                                    si + ":" + fi,
                                  )
                                }
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  const [fromS, fromF] = e.dataTransfer
                                    .getData("text/plain")
                                    .split(":")
                                    .map(Number);
                                  if (!Number.isInteger(fromS)) return;
                                  const next = structuredClone(form),
                                    [moving] = next[fromS].fields.splice(
                                      fromF,
                                      1,
                                    );
                                  next[si].fields.splice(fi, 0, moving);
                                  setForm(next);
                                }}
                              >
                                <span className="handle">☰</span>
                                <input
                                  aria-label="Field label"
                                  value={f.label}
                                  onChange={(e) =>
                                    setField(si, fi, { label: e.target.value })
                                  }
                                />
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={f.required}
                                    onChange={(e) =>
                                      setField(si, fi, {
                                        required: e.target.checked,
                                      })
                                    }
                                  />{" "}
                                  Required
                                </label>
                                <button
                                  className="secondary"
                                  onClick={() => removeField(si, fi)}
                                >
                                  Remove
                                </button>
                              </div>
                            ))}
                            <div className="button-row">
                              <select id={"type" + si} defaultValue="text">
                                <option value="text">Short text</option>
                                <option value="textarea">Long text</option>
                                <option value="email">Email</option>
                                <option value="tel">Phone</option>
                                <option value="date">Date</option>
                                <option value="number">Number</option>
                                <option value="checkbox">Checkbox</option>
                              </select>
                              <button
                                className="secondary"
                                onClick={() =>
                                  addField(
                                    si,
                                    (
                                      document.getElementById(
                                        "type" + si,
                                      ) as unknown as HTMLSelectElement
                                    ).value,
                                  )
                                }
                              >
                                Add field
                              </button>
                            </div>
                          </section>
                        ))}
                        <div className="button-row">
                          <button
                            className="secondary"
                            onClick={() =>
                              setForm([
                                ...form,
                                { title: "New section", fields: [] },
                              ])
                            }
                          >
                            Add section
                          </button>
                          <button
                            className="primary"
                            onClick={() =>
                              saveSettings("form", { form: { sections: form } })
                            }
                          >
                            Publish form
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )
              )}
            </>
          )}
        </main>
      </div>
      <footer>
        FEDMOGA · Knowledge, Discipline and Unity · Membership portal
      </footer>
    </>
  );
}
