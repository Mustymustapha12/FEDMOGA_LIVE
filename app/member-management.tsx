"use client";

import RecordPagination from "./record-pagination";

import { useEffect, useState, type ReactNode } from "react";
import type { MemberList, RenewalList } from "../server/membership-admin";
import type { MemberDetail } from "../server/admin-records";
import type { Section } from "./form-config";
import { DeleteEntryButton } from "./recycle-bin";
import { MemberView } from "./admin-record-view";
import { DeactivateAccountButton } from "./account-management";
import {
  duesPlanLabel,
  duesPlans,
  memberPaymentStatus,
  naira,
} from "./membership-display";
import { reportSequence } from "./report-data";
import { DuesReminderButton } from "./dues-reminders";

const cohorts = [
  ["all", "All Members", "all"],
  ["up-to-date", "Paid / Up to date", "upToDate"],
  ["owing", "Owing", "owing"],
  ["overdue", "Overdue", "overdue"],
  ["expiring", "Expiring in 30 days", "expiring"],
] as const;
export type MemberCohort = (typeof cohorts)[number][0];

async function read<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Request failed");
  return data;
}

function usePage<T>(path: string, revision: number) {
  const [result, setResult] = useState<{
    path: string;
    data?: T;
    error?: string;
  }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    read<T>(path, { signal: abort.signal })
      .then((data) => {
        if (!abort.signal.aborted) setResult({ path, data });
      })
      .catch((error: Error) => {
        if (!abort.signal.aborted) setResult({ path, error: error.message });
      });
    return () => abort.abort();
  }, [path, revision, retry]);
  const current = result?.path === path ? result : undefined;
  return {
    data: current?.data,
    feedback: current?.error ? (
      <div role="alert">
        <p>{current.error}</p>
        <button
          className="secondary"
          onClick={() => setRetry((value) => value + 1)}
        >
          Retry
        </button>
      </div>
    ) : !current?.data ? (
      <p role="status">Loading records…</p>
    ) : null,
  };
}

function SortOrder({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      Sort order
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="asc">Ascending</option>
        <option value="desc">Descending</option>
      </select>
    </label>
  );
}

const memberFilters = {
  direction: "asc",
  name: "",
  email: "",
  phone: "",
  status: "all",
  plan: "all",
  expiryFrom: "",
  expiryTo: "",
};
const renewalFilters = {
  direction: "asc",
  search: "",
  status: "all",
  plan: "all",
};

function PlanOptions() {
  return (
    <>
      <option value="all">All plans</option>
      {duesPlans.map(([key, label]) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
    </>
  );
}

function Directory({
  revision,
  initialCohort,
  onView,
  onArchived,
}: {
  revision: number;
  initialCohort: MemberCohort;
  onView: (id: string) => void;
  onArchived: () => void;
}) {
  const [cohort, setCohort] = useState(initialCohort);
  const [draft, setDraft] = useState(memberFilters);
  const [applied, setApplied] = useState(memberFilters);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const params = new URLSearchParams({
    ...applied,
    cohort,
    page: String(page),
    size: String(size),
  });
  const { data, feedback } = usePage<MemberList>(
    "/api/admin/members/list?" + params,
    revision,
  );
  return (
    <section>
      <div className="toolbar">
        <h2>All Members</h2>
        {data && (
          <span className="pill">{data.mode === "live" ? "Live" : "Test"}</span>
        )}
      </div>
      <div
        className="button-row membership-cohorts"
        aria-label="Member groups"
        role="group"
      >
        {cohorts.map(([key, label, count]) => (
          <button
            className={cohort === key ? "primary" : "secondary"}
            aria-pressed={cohort === key}
            key={key}
            onClick={() => {
              setCohort(key);
              setPage(1);
            }}
          >
            {label}
            {data?.totals && (
              <span aria-hidden="true"> · {data.totals[count]}</span>
            )}
          </button>
        ))}
      </div>
      <p>
        Owing means a positive balance for one renewal at current prices.
        Overdue follows the existing grace period.
        {data?.totals && (
          <>
            {" "}
            Estimated outstanding for this mode:{" "}
            {naira(Number(data.totals.outstanding))}.
          </>
        )}
      </p>
      <form
        className="card membership-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied(draft);
          setPage(1);
        }}
      >
        <div className="membership-filter-fields">
          <SortOrder
            value={draft.direction}
            onChange={(direction) => setDraft({ ...draft, direction })}
          />
          {(
            [
              ["name", "Name"],
              ["email", "Email"],
              ["phone", "Phone"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                value={draft[key]}
                maxLength={255}
                onChange={(event) =>
                  setDraft({ ...draft, [key]: event.target.value })
                }
              />
            </label>
          ))}
          <label>
            Membership status
            <select
              aria-label="Membership status"
              value={draft.status}
              onChange={(event) =>
                setDraft({ ...draft, status: event.target.value })
              }
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="overdue">Overdue</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <label>
            Renewal plan
            <select
              aria-label="Renewal plan"
              value={draft.plan}
              onChange={(event) =>
                setDraft({ ...draft, plan: event.target.value })
              }
            >
              <PlanOptions />
            </select>
          </label>
          <label>
            Expiry from
            <input
              type="date"
              value={draft.expiryFrom}
              onChange={(event) =>
                setDraft({ ...draft, expiryFrom: event.target.value })
              }
            />
          </label>
          <label>
            Expiry through
            <input
              type="date"
              value={draft.expiryTo}
              onChange={(event) =>
                setDraft({ ...draft, expiryTo: event.target.value })
              }
            />
          </label>
        </div>
        <div className="button-row">
          <button type="submit" className="primary">
            Apply filters
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setDraft(memberFilters);
              setApplied(memberFilters);
              setCohort("all");
              setPage(1);
            }}
          >
            Clear filters
          </button>
        </div>
      </form>
      <RecordPagination
        page={page}
        size={size}
        total={data?.total}
        onPage={setPage}
        onSize={(value) => {
          setSize(value);
          setPage(1);
        }}
      />
      {feedback}
      {data &&
        (data.members.length ? (
          <div
            className="table-wrap record-scroll"
            role="region"
            aria-label="Matching records"
            tabIndex={0}
          >
            <table className="membership-table">
              <thead>
                <tr>
                  <th className="serial-number" scope="col">
                    S/N
                  </th>
                  {[
                    "Member",
                    "Status",
                    "Dues period",
                    "Amount paid",
                    "Outstanding",
                    "Expiry",
                    "Payment status",
                    "Action",
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.members.map((member, index) => (
                  <tr key={member.id}>
                    <td className="serial-number" data-label="S/N">
                      {reportSequence(
                        (data.page - 1) * data.size + index,
                        Number(data.total),
                        applied.direction,
                      )}
                    </td>
                    <td data-label="Member">
                      <strong>{member.name}</strong>
                      <br />
                      {member.email}
                      <br />
                      {member.phone}
                    </td>
                    <td data-label="Status">
                      <span className="pill">
                        {member.status[0].toUpperCase() +
                          member.status.slice(1)}
                      </span>
                      {!member.enabled && (
                        <>
                          <br />
                          <small>Access disabled</small>
                        </>
                      )}
                    </td>
                    <td data-label="Dues period">
                      {duesPlanLabel(
                        member.currentPeriod?.plan ?? member.preferredPlan,
                      )}
                      {member.currentPeriod && (
                        <>
                          <br />
                          <small>
                            {member.currentPeriod.start} –{" "}
                            {member.currentPeriod.end}
                          </small>
                        </>
                      )}
                      {member.currentPeriod &&
                        member.currentPeriod.plan !== member.preferredPlan && (
                          <>
                            <br />
                            <small>
                              Next renewal:{" "}
                              {duesPlanLabel(member.preferredPlan)}
                            </small>
                          </>
                        )}
                    </td>
                    <td data-label="Amount paid">{naira(member.amountPaid)}</td>
                    <td data-label="Outstanding">
                      {naira(member.outstanding)}
                    </td>
                    <td data-label="Expiry">{member.paidUntil ?? "—"}</td>
                    <td data-label="Payment status">
                      {memberPaymentStatus(
                        member.status,
                        member.outstanding,
                        member.pendingPayments,
                      )}
                      {member.status === "active" &&
                        member.pendingPayments > 0 && (
                          <>
                            <br />
                            <small>Renewal pending</small>
                          </>
                        )}
                    </td>
                    <td data-label="Action">
                      <button
                        className="secondary"
                        aria-label={"View " + member.name}
                        onClick={() => onView(member.id)}
                      >
                        View
                      </button>
                      <DeleteEntryButton
                        kind="member"
                        id={member.id}
                        label={member.name}
                        onArchived={() => {
                          setPage(1);
                          onArchived();
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>
            {data.total
              ? "This page has no records. Choose Previous to return to the results."
              : "No members match these filters."}
          </p>
        ))}
    </section>
  );
}

function Renewals({
  revision,
  onView,
  onArchived,
  openMembers,
  openSettings,
}: {
  revision: number;
  onView: (id: string) => void;
  onArchived: () => void;
  openMembers: (cohort: MemberCohort) => void;
  openSettings: () => void;
}) {
  const [draft, setDraft] = useState(renewalFilters);
  const [applied, setApplied] = useState(renewalFilters);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const params = new URLSearchParams({
    ...applied,
    page: String(page),
    size: String(size),
  });
  const { data, feedback } = usePage<RenewalList>(
    "/api/admin/dues/renewals?" + params,
    revision,
  );
  return (
    <section>
      <div className="toolbar">
        <h2>Dues &amp; Renewals</h2>
        <button className="secondary" onClick={openSettings}>
          Dues settings and bank approvals
        </button>
      </div>
      {data && (
        <dl className="record-fields">
          {duesPlans.map(([key, label]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>
                {data.config.prices[key] > 0
                  ? naira(data.config.prices[key])
                  : "Disabled"}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="button-row" role="group" aria-label="Monitor member dues">
        {cohorts.slice(1).map(([key, label]) => (
          <button
            key={key}
            className="secondary"
            onClick={() => openMembers(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {data?.summary && (
        <p>
          Dues collected:{" "}
          <strong>{naira(Number(data.summary.paidKobo) / 100)}</strong>
          {" · "}
          {data.summary.paid} paid · {data.summary.pending} pending
        </p>
      )}
      <h3>
        Renewal payments
        {data && <small> · {data.mode === "live" ? "Live" : "Test"}</small>}
      </h3>
      <form
        className="card membership-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied(draft);
          setPage(1);
        }}
      >
        <div className="membership-filter-fields">
          <SortOrder
            value={draft.direction}
            onChange={(direction) => setDraft({ ...draft, direction })}
          />
          <label>
            Member or reference
            <input
              value={draft.search}
              maxLength={255}
              onChange={(event) =>
                setDraft({ ...draft, search: event.target.value })
              }
            />
          </label>
          <label>
            Payment status
            <select
              aria-label="Payment status"
              value={draft.status}
              onChange={(event) =>
                setDraft({ ...draft, status: event.target.value })
              }
            >
              <option value="all">All payments</option>
              <option value="SUCCESS">Paid</option>
              <option value="PENDING">Pending</option>
            </select>
          </label>
          <label>
            Dues plan
            <select
              aria-label="Dues plan"
              value={draft.plan}
              onChange={(event) =>
                setDraft({ ...draft, plan: event.target.value })
              }
            >
              <PlanOptions />
            </select>
          </label>
        </div>
        <div className="button-row">
          <button type="submit" className="primary">
            Apply filters
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setDraft(renewalFilters);
              setApplied(renewalFilters);
              setPage(1);
            }}
          >
            Clear filters
          </button>
          <a
            className="secondary"
            href="/api/admin/reports?kind=payments&category=dues&format=csv"
          >
            Export all dues payments
          </a>
        </div>
      </form>
      <RecordPagination
        page={page}
        size={size}
        total={data?.total}
        onPage={setPage}
        onSize={(value) => {
          setSize(value);
          setPage(1);
        }}
      />
      {feedback}
      {data &&
        (data.renewals.length ? (
          <div
            className="table-wrap record-scroll"
            role="region"
            aria-label="Matching records"
            tabIndex={0}
          >
            <table className="membership-table">
              <thead>
                <tr>
                  <th className="serial-number" scope="col">
                    S/N
                  </th>
                  {[
                    "Member",
                    "Payment",
                    "Dues amount",
                    "Coverage",
                    "Status",
                    "Action",
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.renewals.map((entry, index) => (
                  <tr key={entry.id}>
                    <td className="serial-number" data-label="S/N">
                      {reportSequence(
                        (data.page - 1) * data.size + index,
                        Number(data.total),
                        applied.direction,
                      )}
                    </td>
                    <td data-label="Member">
                      <strong>{entry.name}</strong>
                      <br />
                      {entry.email}
                    </td>
                    <td data-label="Payment">
                      {entry.externalReference || entry.reference}
                      <br />
                      <small>
                        {entry.source === "Manual"
                          ? "Bank transfer"
                          : entry.source}{" "}
                        · {(entry.paidAt || entry.createdAt).slice(0, 10)}
                      </small>
                      {entry.approvedBy && (
                        <>
                          <br />
                          <small>Approved by {entry.approvedBy}</small>
                        </>
                      )}
                    </td>
                    <td data-label="Dues amount">
                      {naira(Number(entry.amountKobo) / 100)}
                    </td>
                    <td data-label="Coverage">
                      {duesPlanLabel(entry.plan)}
                      <br />
                      <small>
                        {entry.periodStart && entry.periodEnd
                          ? entry.periodStart + " – " + entry.periodEnd
                          : "—"}
                      </small>
                    </td>
                    <td data-label="Status">
                      <span className="pill">
                        {entry.status === "SUCCESS"
                          ? "Paid"
                          : entry.status === "PENDING"
                            ? "Pending"
                            : entry.status}
                      </span>
                    </td>
                    <td data-label="Action">
                      <button
                        className="secondary"
                        aria-label={"View " + entry.name}
                        onClick={() => onView(entry.memberId)}
                      >
                        View
                      </button>
                      <DeleteEntryButton
                        kind="dues"
                        id={entry.id}
                        label={entry.name}
                        onArchived={() => {
                          setPage(1);
                          onArchived();
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>
            {data.total
              ? "This page has no records. Choose Previous to return to the results."
              : "No renewal payments match these filters."}
          </p>
        ))}
    </section>
  );
}

export default function MemberManagement({
  section,
  initialCohort,
  form,
  superAdmin,
  openMembers,
  openSettings,
}: {
  section: "members" | "renewals";
  initialCohort: MemberCohort;
  form: Section[];
  superAdmin: boolean;
  openMembers: (cohort: MemberCohort) => void;
  openSettings: () => void;
}) {
  const [id, setId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    error: boolean;
  } | null>(null);

  async function action(
    member: MemberDetail["member"],
    actionName: string,
    enabled?: boolean,
  ) {
    setBusy(true);
    setFeedback(null);
    try {
      const result = await read<{ message: string }>(
        actionName === "badge"
          ? "/api/admin/members/badge"
          : "/api/admin/members/action",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: member.id, action: actionName, enabled }),
        },
      );
      setRevision((value) => value + 1);
      setFeedback({ message: result.message, error: false });
    } catch (error) {
      setFeedback({ message: String(error), error: true });
    } finally {
      setBusy(false);
    }
  }
  function actions(member: MemberDetail["member"]): ReactNode {
    return (
      <>
        <div className="button-row">
          <DuesReminderButton
            target={{ memberId: member.id }}
            disabled={busy}
          />
          <button
            className="secondary"
            disabled={busy}
            onClick={() => action(member, "activation")}
          >
            {member.emailVerified ? "Password reset email" : "Activation email"}
          </button>
          {superAdmin && !!member.enabled && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => action(member, "badge")}
            >
              Email membership badge
            </button>
          )}
          {superAdmin &&
            (member.enabled ? (
              <DeactivateAccountButton
                id={member.id}
                email={member.email}
                name={member.name}
                role="Member"
                type="member"
                onSuccess={() => {
                  setFeedback({
                    message: "Member account deactivated.",
                    error: false,
                  });
                  setRevision((value) => value + 1);
                }}
              />
            ) : (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  if (window.confirm("Enable this member's sign-in access?"))
                    void action(member, "enabled", true);
                }}
              >
                Enable access
              </button>
            ))}
        </div>
        {feedback && (
          <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>
        )}
      </>
    );
  }
  function open(id: string) {
    setFeedback(null);
    setId(id);
  }
  return (
    <>
      {section === "members" ? (
        <Directory
          revision={revision}
          initialCohort={initialCohort}
          onView={open}
          onArchived={() => setRevision((value) => value + 1)}
        />
      ) : (
        <Renewals
          revision={revision}
          onView={open}
          onArchived={() => setRevision((value) => value + 1)}
          openMembers={openMembers}
          openSettings={openSettings}
        />
      )}
      {id && (
        <MemberView
          key={id}
          id={id}
          form={form}
          onClose={() => setId(null)}
          revision={revision}
          actions={actions}
        />
      )}
    </>
  );
}
