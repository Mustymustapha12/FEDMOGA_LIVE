"use client";

import { useEffect, useState } from "react";
import { RecordDialog } from "./admin-record-view";
import { duesPlanLabel, naira } from "./membership-display";
import type {
  ReminderHistory,
  ReminderPreview,
} from "../server/dues-reminders";

const endpoint = "/api/admin/dues/reminders";

async function reminderAction(body: object) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Reminder request failed.");
  return data;
}

export function DuesReminderButton({
  target,
  disabled,
  onQueued,
}: {
  target: { memberId: string } | { filters: Record<string, string> };
  disabled?: boolean;
  onQueued?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<ReminderPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const bulk = "filters" in target;
  async function review() {
    setOpen(true);
    setPending(true);
    setPreview(null);
    setError("");
    setResult("");
    setConfirmed(false);
    try {
      setPreview(await reminderAction({ ...target, action: "preview" }));
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not preview recipients.",
      );
    } finally {
      setPending(false);
    }
  }
  async function queue() {
    if (!confirmed || !preview?.token) return;
    setPending(true);
    setError("");
    try {
      const data = await reminderAction({
        action: "confirm",
        confirmed: true,
        token: preview.token,
      });
      setResult(
        `${data.queued} queued · ${data.duplicates} already queued today · ${data.changed} skipped because details or eligibility changed.`,
      );
      onQueued?.();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not queue reminders.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button
        className="secondary"
        disabled={disabled || pending}
        onClick={review}
      >
        {bulk ? "Preview bulk dues reminders" : "Dues reminder"}
      </button>
      {open && (
        <RecordDialog
          title={bulk ? "Review bulk dues reminders" : "Review dues reminder"}
          onClose={() => {
            if (!pending) setOpen(false);
          }}
        >
          {pending && (
            <p role="status">
              {preview
                ? "Queueing confirmed reminders…"
                : "Checking outstanding dues…"}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {preview && (
            <>
              <p>
                <strong>
                  {preview.count}{" "}
                  {preview.count === 1 ? "recipient" : "recipients"}
                </strong>{" "}
                · Estimated outstanding {naira(preview.total)}
              </p>
              {preview.count ? (
                <>
                  <p>{preview.paymentInstructions}</p>
                  <div className="table-wrap">
                    <table className="membership-table">
                      <thead>
                        <tr>
                          <th>Member</th>
                          <th>Recipient</th>
                          <th>Plan</th>
                          <th>Estimate</th>
                          <th>Paid through</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.recipients.map((recipient) => (
                          <tr key={recipient.id}>
                            <td data-label="Member">{recipient.name}</td>
                            <td data-label="Recipient">{recipient.email}</td>
                            <td data-label="Plan">
                              {duesPlanLabel(recipient.plan)}
                            </td>
                            <td data-label="Estimate">
                              {naira(recipient.amount)}
                            </td>
                            <td data-label="Paid through">
                              {recipient.dueDate || "No date recorded"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!result && (
                    <>
                      <label>
                        <input
                          type="checkbox"
                          checked={confirmed}
                          disabled={pending}
                          onChange={(event) =>
                            setConfirmed(event.target.checked)
                          }
                        />{" "}
                        I reviewed the recipients and confirm queueing these
                        reminders.
                      </label>
                      <button
                        className="primary"
                        disabled={!confirmed || pending}
                        onClick={queue}
                      >
                        Confirm and queue reminders
                      </button>
                    </>
                  )}
                </>
              ) : (
                <p>
                  No eligible recipients with an outstanding balance match this
                  preview.
                </p>
              )}
            </>
          )}
          {result && (
            <p role="status">{result} Queueing does not confirm delivery.</p>
          )}
        </RecordDialog>
      )}
    </>
  );
}

function outcome(status: unknown, attempts: unknown) {
  if (status === "SENT") return "Submitted to SMTP";
  if (status === "PENDING")
    return Number(attempts) > 0 ? "Retry scheduled" : "Queued";
  if (status === "PROCESSING") return "Processing";
  if (status === "UNCERTAIN") return "Submission uncertain";
  if (status === "SKIPPED") return "Skipped";
  if (status === "FAILED") return "Failed";
  return "Queue record unavailable";
}

export function DuesReminderHistory({ revision }: { revision: number }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReminderHistory | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    fetch(endpoint + "?page=" + page, {
      cache: "no-store",
      signal: stop.signal,
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error || "Could not load reminder history.");
        if (!stop.signal.aborted) {
          setData(data);
          setError("");
        }
      })
      .catch((failure: Error) => {
        if (!stop.signal.aborted) setError(failure.message);
      });
    return () => stop.abort();
  }, [page, revision, refresh]);
  return (
    <section className="section">
      <div className="toolbar">
        <h3>Dues reminder history</h3>
        <button className="secondary" onClick={() => setRefresh((n) => n + 1)}>
          Refresh delivery status
        </button>
      </div>
      <p>
        These outcomes describe the mail queue and SMTP submission. Inbox
        delivery and reading are not tracked.
      </p>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">Loading reminder history…</p>
      ) : (
        <>
          {data.reminders.length ? (
            <div className="table-wrap">
              <table className="membership-table">
                <thead>
                  <tr>
                    <th>Recipient</th>
                    <th>Queued by</th>
                    <th>Outcome</th>
                    <th>Timing</th>
                  </tr>
                </thead>
                <tbody>
                  {data.reminders.map((row) => (
                    <tr key={row.id}>
                      <td data-label="Recipient">
                        <strong>{row.name}</strong>
                        <br />
                        {row.recipient}
                        <br />
                        {row.memberId}
                      </td>
                      <td data-label="Queued by">
                        {row.actor}
                        <br />
                        {row.type}
                      </td>
                      <td data-label="Outcome">
                        {outcome(row.status, row.attempts)}
                        {row.reason && (
                          <>
                            <br />
                            {row.reason}
                          </>
                        )}
                      </td>
                      <td data-label="Timing">
                        Queued {row.queuedAt}
                        {row.lastAttemptAt && (
                          <>
                            <br />
                            Attempted {row.lastAttemptAt}
                          </>
                        )}
                        {row.submittedAt && (
                          <>
                            <br />
                            Submitted {row.submittedAt}
                          </>
                        )}
                        {row.status === "PENDING" &&
                          Number(row.attempts) > 0 && (
                            <>
                              <br />
                              Retry {row.retryAt}
                            </>
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No reminder history for this payment mode.</p>
          )}
          <div className="toolbar membership-paging">
            <span>
              {data.total} reminders · Page {data.page} of{" "}
              {Math.max(1, Math.ceil(data.total / data.size))}
            </span>
            <div className="button-row">
              <button
                className="secondary"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <button
                className="secondary"
                disabled={page * data.size >= data.total}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
