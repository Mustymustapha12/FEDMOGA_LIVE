"use client";

import RecordPagination from "./record-pagination";

import { useEffect, useState } from "react";
import { DeleteEntryButton } from "./recycle-bin";
import type { ReportKind, reportPage } from "../server/admin-reports";
import { reportSequence } from "./report-data";
import { duesPlanLabel, naira } from "./membership-display";
import { DuesReminderButton, DuesReminderHistory } from "./dues-reminders";

type Report = Awaited<ReturnType<typeof reportPage>>;
type Row = Report["rows"][number];
const statusLabels: Record<string, string> = {
  SUCCESS: "Paid",
  PENDING: "Pending",
  FAILED: "Failed",
  REJECTED: "Rejected",
  AWAITING_APPROVAL: "Awaiting bank approval",
  active: "Active",
  overdue: "Overdue",
  inactive: "Inactive",
};
const reports = {
  members: "Membership Reports",
  registrations: "Registration Reports",
  payments: "Payment History",
};
const choices = {
  mode: [
    ["test", "Test"],
    ["live", "Live"],
  ],
  status: [
    ["all", "All"],
    ["SUCCESS", "Paid"],
    ["PENDING", "Pending"],
    ["AWAITING_APPROVAL", "Awaiting bank approval"],
    ["FAILED", "Failed"],
    ["REJECTED", "Rejected"],
  ],
  memberStatus: [
    ["all", "All"],
    ["active", "Active"],
    ["overdue", "Overdue"],
    ["inactive", "Inactive"],
  ],
  cohort: [
    ["all", "All members"],
    ["up-to-date", "Paid / up to date"],
    ["owing", "Owing"],
    ["overdue", "Overdue"],
    ["expiring", "Expiring in 30 days"],
  ],
  method: [
    ["all", "All"],
    ["online", "Online / Paystack"],
    ["manual", "Bank transfer / manual"],
  ],
  completion: [
    ["all", "All"],
    ["completed", "Completed"],
    ["incomplete", "Incomplete"],
    ["paid-incomplete", "Paid — Finish Registration"],
  ],
  category: [
    ["all", "All"],
    ["registration", "Registration"],
    ["dues", "Membership dues"],
  ],
  plan: [
    ["all", "All"],
    ["monthly", "Monthly"],
    ["quarterly", "Quarterly"],
    ["annually", "Annual"],
  ],
} as const;
type Field = {
  key: string;
  label: string;
  date?: boolean;
  options?: readonly (readonly [string, string])[];
};
const labels = {
  members: [
    ["total", "Matching members"],
    ["active", "Active / paid up to date"],
    ["owing", "Owing dues"],
    ["overdue", "Overdue"],
    ["expiring", "Expiring in 30 days"],
    ["monthly", "Monthly plan"],
    ["quarterly", "Quarterly plan"],
    ["annually", "Annual plan"],
    ["estimatedOutstanding", "Estimated outstanding"],
    ["confirmedPayments", "Confirmed dues payments"],
    ["pendingPayments", "Pending dues payments"],
    ["renewals", "Confirmed renewals"],
  ],
  registrations: [
    ["total", "Registration records"],
    ["completed", "Completed registrations"],
    ["incomplete", "Incomplete records"],
    ["paid", "Paid transactions"],
    ["pending", "Pending payments"],
    ["awaiting", "Awaiting bank approval"],
    ["approvedBank", "Approved bank / manual"],
    ["online", "Online attempts"],
    ["bank", "Bank / manual records"],
    ["registrationPaidKobo", "Confirmed registration fees"],
  ],
  payments: [
    ["total", "Payment records"],
    ["paid", "Paid"],
    ["pending", "Pending"],
    ["failed", "Recorded failures"],
    ["awaiting", "Awaiting bank approval"],
    ["approvedBank", "Approved bank / manual"],
    ["registrationPaidKobo", "Confirmed registration fees"],
    ["duesPaidKobo", "Confirmed dues"],
  ],
} as const;

function filterFields(kind: ReportKind): Field[] {
  const common = [
    {
      key: "direction",
      label: "Sort order",
      options: [
        ["asc", "Ascending"],
        ["desc", "Descending"],
      ] as const,
    },
    { key: "mode", label: "Payment mode", options: choices.mode },
    { key: "name", label: "Name" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
  ];
  const payment = [
    { key: "paymentFrom", label: "Payment date from", date: true },
    { key: "paymentTo", label: "Payment date through", date: true },
  ];
  if (kind === "members")
    return [
      ...common,
      {
        key: "status",
        label: "Membership status",
        options: choices.memberStatus,
      },
      { key: "cohort", label: "Member group", options: choices.cohort },
      { key: "plan", label: "Dues plan", options: choices.plan },
      { key: "expiryFrom", label: "Expiry from", date: true },
      { key: "expiryTo", label: "Expiry through", date: true },
      ...payment,
    ];
  return [
    ...common,
    ...(kind === "registrations"
      ? [
          {
            key: "registrationFrom",
            label: "Registration started from",
            date: true,
          },
          {
            key: "registrationTo",
            label: "Registration started through",
            date: true,
          },
          {
            key: "completion",
            label: "Completion",
            options: choices.completion,
          },
        ]
      : [
          {
            key: "category",
            label: "Payment category",
            options: choices.category,
          },
        ]),
    { key: "status", label: "Payment status", options: choices.status },
    { key: "method", label: "Payment method", options: choices.method },
    { key: "reference", label: "Transaction reference" },
    ...payment,
  ];
}

export type ReportRecord = Row;
type ViewKey = { registrationId: string } | { paymentId: string };
export default function AdminReports({
  kind,
  mode,
  onRegistration,
  onMember,
  onDelete,
  workspace,
  onManual,
  onBankRecord,
  onArchived,
  superAdmin = false,
}: {
  kind: ReportKind;
  mode: string;
  onRegistration: (key: ViewKey) => void;
  onMember: (id: string) => void;
  onDelete?: (id: string) => Promise<boolean>;
  workspace?: "all" | "incomplete" | "bank";
  onManual?: () => void;
  onBankRecord?: (record: Row) => void;
  onArchived?: () => void;
  superAdmin?: boolean;
}) {
  const initial: Record<string, string> =
    workspace === "bank"
      ? { mode, method: "manual", status: "AWAITING_APPROVAL" }
      : workspace === "incomplete"
        ? { mode: "all", completion: "incomplete" }
        : workspace === "all"
          ? { mode: "all", recordView: "combined" }
          : { mode };
  const [draft, setDraft] = useState(initial);
  const [applied, setApplied] = useState(initial);
  const [page, setPage] = useState(1),
    [size, setSize] = useState(25),
    [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Report | null>(null),
    [error, setError] = useState("");
  const [history, setHistory] = useState(false),
    [deliveryRevision, setDeliveryRevision] = useState(0);
  const [recipients, setRecipients] = useState<Record<string, string>>({});
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkAlert, setBulkAlert] = useState<{
    message: string;
    error: boolean;
  } | null>(null);
  const canBulk = superAdmin && workspace === "incomplete";
  const eligible = (row: Row) =>
    canBulk &&
    !!row.paymentId &&
    !row.completed &&
    row.paymentMode === mode &&
    (row.status === "PENDING" || row.status === "SUCCESS");
  const visibleRecipients = (result?.rows || []).filter(eligible);
  const recipientCount = Object.keys(recipients).length;
  const pageSelected =
    visibleRecipients.length > 0 &&
    visibleRecipients.every((row) => recipients[String(row.paymentId)]);
  function selectRows(rows: Row[], checked: boolean) {
    const next = { ...recipients };
    for (const row of rows) {
      const id = String(row.paymentId);
      if (checked) next[id] = String(row.name || row.email || id);
      else delete next[id];
    }
    if (Object.keys(next).length > 50) {
      setBulkAlert({
        message: "Select up to 50 recipients per batch.",
        error: true,
      });
      return;
    }
    setRecipients(next);
  }
  async function queueReminders() {
    if (
      !window.confirm(
        "Queue registration reminders for " +
          recipientCount +
          " selected recipients?",
      )
    )
      return;
    setBulkBusy(true);
    setBulkAlert(null);
    try {
      const response = await fetch("/api/admin/payments/bulk-remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: Object.keys(recipients), confirmed: true }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Unable to queue reminders.");
      setBulkAlert({
        message: `${data.queued} registration reminders queued. ${data.skipped} skipped because they were already queued today or are no longer eligible.`,
        error: false,
      });
      setRecipients({});
    } catch (error) {
      setBulkAlert({ message: String(error), error: true });
    } finally {
      setBulkBusy(false);
    }
  }
  const params = new URLSearchParams({ kind, ...applied }).toString();
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/reports?" + params + "&page=" + page + "&size=" + size, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Could not load this report.");
        if (!controller.signal.aborted) {
          setResult(body);
          setError("");
        }
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [params, page, size, revision]);
  const fields = [
    ...(workspace === "all"
      ? [
          {
            key: "recordView",
            label: "Record view",
            options: [
              ["combined", "Combined records"],
              ["original", "Original records"],
            ] as const,
          },
        ]
      : []),
    ...filterFields(kind),
  ]
    .filter(
      ({ key }) =>
        workspace !== "bank" || !["mode", "method", "completion"].includes(key),
    )
    .map((field) => {
      if (field.key === "mode" && kind !== "members")
        return {
          ...field,
          options: [["all", "All modes"], ...choices.mode] as const,
        };
      if (field.key === "completion" && workspace === "incomplete")
        return {
          ...field,
          options: choices.completion.filter(
            ([key]) => key === "incomplete" || key === "paid-incomplete",
          ),
        };
      return field;
    });
  const membership = kind === "members";
  const title =
    workspace === "all"
      ? "All Registrations"
      : workspace === "incomplete"
        ? "Pending & Incomplete"
        : workspace === "bank"
          ? "Transfer submissions and approval history"
          : reports[kind];
  function action(row: Row) {
    const entry =
      membership && row.id
        ? { kind: "member" as const, id: row.id }
        : row.category === "dues" && row.paymentId
          ? { kind: "dues" as const, id: row.paymentId }
          : row.rowKey.startsWith("intake:")
            ? { kind: "transfer" as const, id: row.rowKey.slice(7) }
            : kind === "registrations" && row.registrationId
              ? { kind: "registration" as const, id: row.registrationId }
              : row.paymentId
                ? { kind: "payment" as const, id: row.paymentId }
                : null;
    return (
      <div className="button-row">
        {viewAction(row)}
        {entry && (
          <DeleteEntryButton
            kind={entry.kind}
            id={String(entry.id)}
            label={
              [
                row.name,
                entry.kind === "registration"
                  ? row.number
                  : row.reference || row.email,
              ]
                .filter(Boolean)
                .join(" · ") || String(entry.id)
            }
            onArchived={() => {
              setPage(1);
              setRevision((value) => value + 1);
              onArchived?.();
            }}
          />
        )}
      </div>
    );
  }
  function viewAction(row: Row) {
    if (membership && row.id)
      return (
        <button className="secondary" onClick={() => onMember(String(row.id))}>
          View member
        </button>
      );
    if (row.category === "dues" && row.memberId)
      return (
        <button
          className="secondary"
          onClick={() => onMember(String(row.memberId))}
        >
          View member
        </button>
      );
    if (row.paymentId)
      return (
        <>
          <button
            className="secondary"
            onClick={() =>
              onRegistration(
                row.registrationId
                  ? { registrationId: String(row.registrationId) }
                  : { paymentId: String(row.paymentId) },
              )
            }
          >
            View registration
          </button>
          {kind === "payments" &&
            row.method === "manual" &&
            row.approvedBy &&
            onDelete && (
              <button
                className="secondary"
                onClick={async () => {
                  if (await onDelete(String(row.paymentId)))
                    setRevision((value) => value + 1);
                }}
              >
                Delete manual test entry
              </button>
            )}
        </>
      );
    if (row.rowKey.startsWith("intake:") && onBankRecord)
      return (
        <button className="secondary" onClick={() => onBankRecord(row)}>
          View transfer
        </button>
      );
    if (row.status === "AWAITING_APPROVAL" && onManual)
      return (
        <button className="secondary" onClick={onManual}>
          Review bank transfers
        </button>
      );
    return null;
  }
  const headers = membership
    ? [
        "Member",
        "Status / plan",
        "Expiry",
        "Confirmed dues",
        "Estimated outstanding",
        "Renewals",
        "Action",
      ]
    : [
        "Record",
        "Payment",
        "Reference",
        "Dates",
        "Amount",
        "Approval",
        "Action",
      ];
  return (
    <section>
      <h2>{title}</h2>
      {canBulk && (
        <div className="toolbar">
          <button
            type="button"
            disabled={!recipientCount || bulkBusy}
            onClick={() => void queueReminders()}
          >
            {bulkBusy
              ? "Queueing…"
              : "Queue selected reminders (" + recipientCount + ")"}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!recipientCount || bulkBusy}
            onClick={() => setRecipients({})}
          >
            Clear selection
          </button>
          {!!recipientCount && (
            <details>
              <summary>Review selected recipients</summary>
              <ul>
                {Object.entries(recipients).map(([id, name]) => (
                  <li key={id}>
                    {name}{" "}
                    <button
                      type="button"
                      className="secondary"
                      disabled={bulkBusy}
                      onClick={() =>
                        setRecipients((previous) => {
                          const next = { ...previous };
                          delete next[id];
                          return next;
                        })
                      }
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {bulkAlert && (
        <div
          className={
            "alert " + (bulkAlert.error ? "alert-danger" : "alert-success")
          }
          role={bulkAlert.error ? "alert" : "status"}
        >
          <strong>
            {bulkAlert.error ? "Action needed" : "Action complete"}
          </strong>
          <p>{bulkAlert.message}</p>
        </div>
      )}
      {workspace === "incomplete" && (
        <p>
          Open a paid entry to share its private registration link. For an
          unpaid checkout, open the existing entry to send a payment reminder.
          The reminder checks payment first.
        </p>
      )}
      {membership ? (
        <p>
          Outstanding is one estimated renewal at current dues prices. Payment
          date filters select members with a dated payment and scope dues totals
          to that range.
        </p>
      ) : kind === "registrations" ? (
        <p>
          Registration records include completed forms, unfinished checkouts and
          recorded bank transfers awaiting approval.
          {workspace === "all" &&
            " Choose Original records to list every record in the ledger."}
        </p>
      ) : (
        <p>
          Registration fees and dues are counted separately. Unverified attempts
          remain pending unless the ledger records a failure.
        </p>
      )}
      <form
        className="card membership-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied(draft);
          setPage(1);
          setResult(null);
          setError("");
          setRevision((value) => value + 1);
        }}
      >
        <div className="membership-filter-fields">
          {fields.map((field) => (
            <label key={field.key}>
              {field.label}
              {field.options ? (
                <select
                  aria-label={field.label}
                  value={
                    draft[field.key] ??
                    (field.key === "direction" ? "asc" : "all")
                  }
                  onChange={(event) =>
                    setDraft({ ...draft, [field.key]: event.target.value })
                  }
                >
                  {field.options.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label={field.label}
                  type={field.date ? "date" : "text"}
                  maxLength={field.date ? undefined : 255}
                  value={draft[field.key] ?? ""}
                  onChange={(event) =>
                    setDraft({ ...draft, [field.key]: event.target.value })
                  }
                />
              )}
            </label>
          ))}
        </div>
        <div className="button-row">
          <button className="primary">Apply filters</button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setDraft(initial);
              setApplied(initial);
              setPage(1);
              setResult(null);
              setError("");
              setRevision((value) => value + 1);
            }}
          >
            Clear filters
          </button>
          {result && !error && (
            <a
              className="secondary"
              href={"/api/admin/reports?" + params + "&format=csv"}
            >
              Export all matching CSV
            </a>
          )}
        </div>
      </form>
      {membership && (
        <div className="button-row">
          <DuesReminderButton
            target={{ filters: applied }}
            disabled={!result || !!error || applied.mode !== mode}
            onQueued={() => {
              setHistory(true);
              setDeliveryRevision((value) => value + 1);
            }}
          />
          <button
            className="secondary"
            aria-expanded={history}
            onClick={() => setHistory(!history)}
          >
            {history ? "Hide reminder history" : "Show reminder history"}
          </button>
        </div>
      )}
      {history && <DuesReminderHistory revision={deliveryRevision} />}
      {error ? (
        <p role="alert">{error}</p>
      ) : !result ? (
        <p role="status">Loading {title.toLowerCase()}…</p>
      ) : (
        <>
          {!workspace && (
            <dl className="record-fields report-summary">
              {labels[kind].map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>
                    {key.endsWith("Kobo")
                      ? naira(Number(result.summary?.[key] || 0) / 100)
                      : key === "estimatedOutstanding"
                        ? naira(Number(result.summary?.[key] || 0))
                        : Number(result.summary?.[key] || 0).toLocaleString(
                            "en-NG",
                          )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <RecordPagination
            page={result.page}
            size={size}
            total={result.total}
            onPage={(next) => {
              setPage(next);
              setResult(null);
            }}
            onSize={(next) => {
              setSize(next);
              setPage(1);
              setResult(null);
            }}
          />
          {!result.rows.length ? (
            <p>No matching records.</p>
          ) : (
            <div
              className="table-wrap record-scroll"
              role="region"
              aria-label={title + " results"}
              tabIndex={0}
            >
              <table className="membership-table">
                <thead>
                  <tr>
                    {canBulk && (
                      <th scope="col">
                        <input
                          type="checkbox"
                          aria-label="Select eligible recipients on this page"
                          disabled={!visibleRecipients.length || bulkBusy}
                          checked={pageSelected}
                          onChange={(e) =>
                            selectRows(visibleRecipients, e.target.checked)
                          }
                        />
                      </th>
                    )}
                    {["S/N", ...headers].map((label) => (
                      <th
                        key={label}
                        className={
                          label === "S/N" ? "serial-number" : undefined
                        }
                        scope="col"
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, index) => (
                    <tr key={row.rowKey}>
                      {canBulk && (
                        <td data-label="Select">
                          {eligible(row) && (
                            <input
                              type="checkbox"
                              aria-label={"Select " + row.name}
                              checked={!!recipients[String(row.paymentId)]}
                              disabled={bulkBusy}
                              onChange={(e) =>
                                selectRows([row], e.target.checked)
                              }
                            />
                          )}
                        </td>
                      )}
                      <td className="serial-number" data-label="S/N">
                        {reportSequence(
                          (result.page - 1) * result.size + index,
                          result.total,
                          applied.direction ?? "asc",
                        )}
                      </td>
                      {membership ? (
                        <>
                          <td data-label="Member">
                            <strong>{row.name}</strong>
                            {!!row.consolidated && (
                              <>
                                {" "}
                                <span className="pill">Combined record</span>
                              </>
                            )}
                            <br />
                            {row.email}
                            <br />
                            {row.phone}
                          </td>
                          <td data-label="Status / plan">
                            {statusLabels[String(row.status)]}
                            <br />
                            {duesPlanLabel(String(row.preferredPlan))}
                          </td>
                          <td data-label="Expiry">{row.paidUntil || "—"}</td>
                          <td data-label="Confirmed dues">
                            {naira(Number(row.paidKobo) / 100)}
                            {row.lastPaid && (
                              <>
                                <br />
                                <small>
                                  Last paid {String(row.lastPaid).slice(0, 10)}
                                </small>
                              </>
                            )}
                          </td>
                          <td data-label="Estimated outstanding">
                            {naira(Number(row.outstanding))}
                          </td>
                          <td data-label="Renewals">
                            {row.renewals} confirmed
                            <br />
                            {row.pending} pending
                          </td>
                        </>
                      ) : (
                        <>
                          <td data-label="Record">
                            <strong>{row.name}</strong>
                            {!!row.consolidated && (
                              <>
                                {" "}
                                <span className="pill">Combined record</span>
                              </>
                            )}
                            <br />
                            {row.email}
                            <br />
                            {row.phone}
                            {row.number && (
                              <>
                                <br />
                                {row.number}
                              </>
                            )}
                            {kind === "registrations" && (
                              <>
                                <br />
                                {row.completed
                                  ? "Completed"
                                  : row.status === "SUCCESS"
                                    ? "Paid — Finish Registration"
                                    : "Incomplete"}
                              </>
                            )}
                          </td>
                          <td data-label="Payment">
                            {row.category === "dues"
                              ? "Membership dues"
                              : "Registration"}
                            <br />
                            {row.method === "manual"
                              ? "Bank transfer / manual"
                              : "Online / Paystack"}
                            <br />
                            <small>
                              {row.paymentMode === "test" ? "Test" : "Live"}
                            </small>
                            <br />
                            <span className="pill">
                              {statusLabels[String(row.status)] || row.status}
                            </span>
                          </td>
                          <td data-label="Reference">{row.reference}</td>
                          <td data-label="Dates">
                            Record {String(row.sortAt).slice(0, 10)}
                            <br />
                            {row.paidAt
                              ? "Paid " + String(row.paidAt).slice(0, 10)
                              : row.reportedDate
                                ? "Reported " + row.reportedDate
                                : "No recorded payment date"}
                          </td>
                          <td data-label="Amount">
                            {naira(Number(row.amountKobo) / 100)}
                          </td>
                          <td data-label="Approval">
                            {row.approvedBy ? (
                              <>
                                {row.approvedBy}
                                <br />
                                {String(row.approvedAt || "").slice(0, 10)}
                              </>
                            ) : row.rejectedBy ? (
                              <>
                                Rejected by {row.rejectedBy}
                                <br />
                                {String(row.rejectedAt || "").slice(0, 10)}
                              </>
                            ) : row.submittedBy ? (
                              <>Recorded by {row.submittedBy}</>
                            ) : (
                              "—"
                            )}
                          </td>
                        </>
                      )}
                      <td data-label="Action">{action(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
