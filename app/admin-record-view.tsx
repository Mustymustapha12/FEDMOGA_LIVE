"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { MemberDetail, RegistrationDetail } from "../server/admin-records";
import { reportAnswers } from "./report-data";

import {
  duesPlanLabel as planLabel,
  naira as money,
  memberPaymentStatus,
} from "./membership-display";

const paymentStatus = (status: string) =>
  status === "SUCCESS"
    ? "Paid"
    : status === "PENDING"
      ? "Pending payment"
      : status;
const dateFormat = new Intl.DateTimeFormat("en-NG", {
  dateStyle: "medium",
  timeZone: "Africa/Lagos",
});

function date(value: string | null) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : dateFormat.format(parsed);
}

export function RecordDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="record-dialog"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="toolbar record-dialog-header">
        <h2 id={heading}>{title}</h2>
        <button autoFocus className="secondary" onClick={onClose}>
          Close
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function RecordFields({ fields }: { fields: [string, ReactNode][] }) {
  return (
    <dl className="record-fields">
      {fields.map(([label, value], index) => (
        <div key={index}>
          <dt>{label}</dt>
          <dd>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

function RecordContent<T>({
  url,
  revision = 0,
  children,
}: {
  url: string;
  revision?: number;
  children: (record: T) => ReactNode;
}) {
  const [result, setResult] = useState<{ data: T } | { error: string } | null>(
    null,
  );
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Request failed");
        if (!controller.signal.aborted) setResult({ data: body });
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setResult({ error: error.message });
      });
    return () => controller.abort();
  }, [url, revision]);

  if (!result) return <p role="status">Loading record…</p>;
  if ("error" in result) return <p role="alert">{result.error}</p>;
  return children(result.data);
}

type FormLabels = { fields: { id: string; label: string }[] }[];
type Payment = RegistrationDetail["matchingAttempts"][number];

function PaymentDetails({ payment }: { payment: Payment }) {
  return (
    <RecordFields
      fields={[
        [
          payment.externalReference
            ? "Bank / payment reference"
            : "Paystack reference",
          payment.externalReference || payment.reference,
        ],
        [
          "Method",
          payment.externalReference
            ? "Bank transfer / manual approval"
            : "Online / Paystack",
        ],
        ["Payment status", paymentStatus(payment.status)],
        ["Amount", money(Number(payment.amount))],
        ["Payment date", date(payment.paidAt)],
        ["Recorded", date(payment.createdAt)],
        ...(payment.approvedBy || payment.approvedAt
          ? ([
              ["Approved by", payment.approvedBy],
              ["Approved on", date(payment.approvedAt)],
            ] as [string, ReactNode][])
          : []),
      ]}
    />
  );
}

function ConsolidatedProfile({
  detail,
  form,
  onPayment,
  onMember,
}: {
  detail: RegistrationDetail;
  form: FormLabels;
  onPayment?: (id: string) => void;
  onMember?: (id: string) => void;
}) {
  const group = detail.consolidation;
  if (!group) return null;
  const labels = {
    fullName: "Full name",
    email: "Email",
    phone: "Phone",
    ...Object.fromEntries(
      form.flatMap((section) =>
        section.fields.map((field) => [field.id, field.label]),
      ),
    ),
  };
  return (
    <section className="record-section">
      <h3>Combined registration record</h3>
      <RecordFields
        fields={Object.entries(group.profile).map(([key, value]) => [
          (labels as Record<string, string>)[key] || key,
          typeof value === "boolean" ? (value ? "Yes" : "No") : value,
        ])}
      />
      <p>
        Last updated by {group.actor} · {date(group.date)}
      </p>
      <h4>Original registrations and histories</h4>
      {group.sources.map((source) => (
        <div className="record-history-entry" key={source.paymentId}>
          <RecordFields
            fields={[
              [
                "Record",
                source.paymentId === group.primary
                  ? "Primary"
                  : "Linked original",
              ],
              ["Name", source.name],
              ["Registration number", source.registrationNumber],
              ["Payment reference", source.reference],
              ["Payment status", paymentStatus(source.paymentStatus)],
            ]}
          />
          <div className="button-row">
            {onPayment && source.paymentId !== detail.record.id && (
              <button
                className="secondary"
                onClick={() => onPayment(source.paymentId)}
              >
                View original registration
              </button>
            )}
            {onMember && source.memberId && (
              <button
                className="secondary"
                onClick={() => onMember(source.memberId!)}
              >
                View membership and dues history
              </button>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

function RegistrationInformation({
  detail,
  form,
}: {
  detail: RegistrationDetail;
  form: FormLabels;
}) {
  const { record, matchingAttempts } = detail;
  const answers = reportAnswers({
    ...record,
    number: record.number ?? "",
    answers: record.answers ?? undefined,
  });
  const fields = form.flatMap((section) => section.fields);
  return (
    <>
      <section className="record-section">
        <h3>Registration details</h3>
        <RecordFields
          fields={[
            ["Full name", record.name],
            ["Email", record.email],
            ["Phone", record.phone],
            ["Registration number", record.number],
            ["Registration date", date(record.registeredAt)],
            [
              "Registration completion",
              record.registrationId || record.completed
                ? "Completed"
                : record.status === "SUCCESS"
                  ? "Paid — finish registration"
                  : "Incomplete",
            ],
            ["Mode", record.mode === "test" ? "Test" : "Live"],
          ]}
        />
        {answers && Object.keys(answers).length > 0 && (
          <>
            <h4>Submitted form</h4>
            <RecordFields
              fields={Object.entries(answers).map(([key, value]) => [
                fields.find((field) => field.id === key)?.label || key,
                typeof value === "boolean"
                  ? value
                    ? "Yes"
                    : "No"
                  : String(value ?? "—"),
              ])}
            />
          </>
        )}
      </section>
      <section className="record-section">
        <h3>Registration payment history</h3>
        <h4>{record.registrationId ? "Linked payment" : "Selected payment"}</h4>
        <PaymentDetails payment={record} />
        <h4>Other matching payment attempts</h4>
        {matchingAttempts.length ? (
          <>
            <p>
              These attempts match the recorded contact details and name. They
              are unlinked to a registration.
            </p>
            {matchingAttempts.map((payment) => (
              <div className="record-history-entry" key={payment.id}>
                <PaymentDetails payment={payment} />
              </div>
            ))}
          </>
        ) : (
          <p>No other matching attempts.</p>
        )}
      </section>
    </>
  );
}

export function RegistrationView({
  recordKey,
  form,
  onClose,
  onDelete,
  onRelatedPayment,
  onRelatedMember,
}: {
  recordKey: { registrationId: string } | { paymentId: string };
  form: FormLabels;
  onClose: () => void;
  onDelete?: (id: string) => Promise<void>;
  onRelatedPayment?: (id: string) => void;
  onRelatedMember?: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState(false);
  const query = new URLSearchParams(recordKey).toString();
  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setMessage("");
    setFailure(false);
    try {
      await action();
      setMessage(success);
    } catch (error) {
      setFailure(true);
      setMessage(error instanceof Error ? error.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  async function paymentAction(
    action: "link" | "resend" | "remind",
    id: string,
  ) {
    const response = await fetch("/api/admin/payments/" + action, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Request failed");
    if (action === "link")
      await navigator.clipboard.writeText(body.registrationUrl);
  }
  return (
    <RecordDialog title="Registration record" onClose={onClose}>
      <RecordContent<RegistrationDetail>
        url={"/api/admin/registrations/detail?" + query}
      >
        {(detail) => {
          const record = detail.record;
          const unfinished = !record.registrationId && !record.completed;
          return (
            <>
              <ConsolidatedProfile
                detail={detail}
                form={form}
                onPayment={onRelatedPayment}
                onMember={onRelatedMember}
              />
              <RegistrationInformation detail={detail} form={form} />
              {record.registrationId && (
                <a
                  className="secondary"
                  href={
                    "/api/admin/registrations/badge?registrationId=" +
                    encodeURIComponent(record.registrationId)
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View membership badge (PDF)
                </a>
              )}

              <div className="button-row">
                {unfinished && record.status === "SUCCESS" && (
                  <>
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => paymentAction("resend", record.id),
                          "Registration link emailed",
                        )
                      }
                    >
                      Email registration link
                    </button>
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => paymentAction("link", record.id),
                          "Registration link copied",
                        )
                      }
                    >
                      Copy registration link
                    </button>
                  </>
                )}
                {unfinished &&
                  record.status === "PENDING" &&
                  !record.externalReference && (
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => paymentAction("remind", record.id),
                          "The mail server accepted the reminder. Inbox delivery is not confirmed.",
                        )
                      }
                    >
                      Send payment reminder
                    </button>
                  )}
                {record.registrationId &&
                  record.mode === "test" &&
                  onDelete &&
                  "registrationId" in recordKey && (
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            "Permanently delete this test registration and its payment?",
                          )
                        )
                          void run(
                            () => onDelete(recordKey.registrationId),
                            "",
                          );
                      }}
                    >
                      Delete test entry
                    </button>
                  )}
              </div>
              {message && <p role={failure ? "alert" : "status"}>{message}</p>}
            </>
          );
        }}
      </RecordContent>
    </RecordDialog>
  );
}

function DuesHistory({ dues }: { dues: MemberDetail["dues"] }) {
  const renewals = dues.filter(
    (entry) =>
      entry.status === "SUCCESS" && entry.periodStart && entry.periodEnd,
  );
  return (
    <>
      <section className="record-section">
        <h3>Renewal history</h3>
        {renewals.length ? (
          <ul className="record-renewals">
            {renewals.map((entry) => (
              <li key={entry.id}>
                {planLabel(entry.plan)} · {date(entry.periodStart)} –{" "}
                {date(entry.periodEnd)} ·{" "}
                {entry.externalReference || entry.reference}
              </li>
            ))}
          </ul>
        ) : (
          <p>No renewals recorded.</p>
        )}
      </section>
      <section className="record-section">
        <h3>Dues payment history</h3>
        {dues.length ? (
          dues.map((entry) => (
            <div className="record-history-entry" key={entry.id}>
              <RecordFields
                fields={[
                  [
                    entry.externalReference
                      ? "Bank reference"
                      : "Transaction reference",
                    entry.externalReference || entry.reference,
                  ],
                  [
                    "Method",
                    entry.source === "Manual"
                      ? "Bank transfer / manual approval"
                      : entry.source,
                  ],
                  ["Dues plan", planLabel(entry.plan)],
                  ["Payment status", paymentStatus(entry.status)],
                  ["Recorded amount", money(Number(entry.feeKobo) / 100)],
                  [
                    "Amount charged",
                    entry.chargedKobo === null
                      ? null
                      : money(Number(entry.chargedKobo) / 100),
                  ],
                  ["Payment date", date(entry.paidAt)],
                  ["Recorded", date(entry.createdAt)],
                  ...(entry.approvedBy
                    ? ([["Approved by", entry.approvedBy]] as [
                        string,
                        ReactNode,
                      ][])
                    : []),
                ]}
              />
            </div>
          ))
        ) : (
          <p>No dues payments recorded.</p>
        )}
      </section>
    </>
  );
}

export function MemberView({
  id,
  form,
  onClose,
  revision,
  actions,
}: {
  id: string;
  form: FormLabels;
  onClose: () => void;
  revision: number;
  actions: (member: MemberDetail["member"]) => ReactNode;
}) {
  return (
    <RecordDialog title="Member profile" onClose={onClose}>
      <RecordContent<MemberDetail>
        url={"/api/admin/members/detail?id=" + encodeURIComponent(id)}
        revision={revision}
      >
        {(detail) => {
          const {
            member,
            status,
            plan,
            outstanding,
            currentPeriod,
            dues,
            amountPaid,
            pendingPayments,
          } = detail;
          const currentPayment = memberPaymentStatus(
            status,
            outstanding,
            pendingPayments,
          );
          return (
            <>
              <section className="record-section">
                <h3>{member.name}</h3>
                <RecordFields
                  fields={[
                    ["Email", member.email],
                    ["Phone", member.phone],
                    [
                      "Membership status",
                      status[0].toUpperCase() + status.slice(1),
                    ],
                    ["Member since", date(member.createdAt)],
                    ["Sign-in access", member.enabled ? "Enabled" : "Disabled"],
                    [
                      "Email verification",
                      member.emailVerified ? "Verified" : "Unverified",
                    ],
                    ["Renewal plan", planLabel(plan)],
                    [
                      "Current dues period",
                      currentPeriod
                        ? planLabel(currentPeriod.plan) +
                          " · " +
                          date(currentPeriod.start) +
                          " – " +
                          date(currentPeriod.end)
                        : "No current period recorded",
                    ],
                    ["Current payment status", currentPayment],
                    ["Amount paid for dues", money(amountPaid)],
                    ["Pending dues payments", pendingPayments],
                    ["Outstanding balance", money(outstanding)],
                    ["Membership expiry", date(member.paidUntil)],
                  ]}
                />
                <p>
                  Outstanding balance is based on one renewal at current prices.
                </p>
                {actions(member)}
              </section>
              <DuesHistory dues={dues} />
              {detail.registration && (
                <>
                  <ConsolidatedProfile
                    detail={detail.registration}
                    form={form}
                  />
                  <RegistrationInformation
                    detail={detail.registration}
                    form={form}
                  />
                </>
              )}
            </>
          );
        }}
      </RecordContent>
    </RecordDialog>
  );
}
