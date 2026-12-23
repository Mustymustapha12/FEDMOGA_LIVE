"use client";
import { useEffect, useState } from "react";
import RecordPagination from "./record-pagination";

type EmailRow = {
  id: string;
  status: string;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
  nextAttempt: string;
  failure: string | null;
  type: string;
  accountEmail: string | null;
  eligible: number;
};
type Data = {
  page: number;
  size: number;
  total: number;
  counts: Record<string, number>;
  rows: EmailRow[];
};
const statuses = [
  "PENDING",
  "PROCESSING",
  "SENT",
  "FAILED",
  "SKIPPED",
  "UNCERTAIN",
];
const endpoint = "/api/admin/email/analysis";

export default function EmailAnalysis() {
  const [data, setData] = useState<Data | null>(null);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [revision, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    fetch(
      endpoint + "?" + new URLSearchParams({ page: String(page), status }),
      { signal: abort.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        if (!abort.signal.aborted) setData(body);
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(String(failure));
      });
    return () => abort.abort();
  }, [page, status, revision]);
  async function retry(row: EmailRow) {
    if (!window.confirm("Attempt to send this email now?")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, confirmed: true }),
      });
      const body = await response.json();
      if (!response.ok) throw Error(body.error);
      setNotice(body.message);
      reload((n) => n + 1);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card">
      <h2>Email analysis</h2>
      <p>
        Tracks queued email attempts. Sent means the mail server accepted the
        message. Inbox delivery and opens are unavailable here.
      </p>
      <p>
        {statuses.map((key) => `${key}: ${data?.counts[key] ?? 0}`).join(" · ")}
      </p>
      <label>
        Status{" "}
        <select
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">All statuses</option>
          {statuses.map((key) => (
            <option key={key}>{key}</option>
          ))}
        </select>
      </label>
      <button
        className="secondary"
        type="button"
        onClick={() => reload((n) => n + 1)}
      >
        Refresh
      </button>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {data ? (
        <>
          <div
            className="table-wrap record-scroll"
            tabIndex={0}
            aria-label="Email status history"
          >
            <table className="membership-table">
              <thead>
                <tr>
                  {[
                    "Type",
                    "Account email",
                    "Status",
                    "Attempts",
                    "Created",
                    "Submitted or next attempt",
                    "Details",
                  ].map((label) => (
                    <th key={label}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.id}>
                    <td data-label="Type">{row.type}</td>
                    <td data-label="Account email">
                      {row.accountEmail || "—"}
                    </td>
                    <td data-label="Status">{row.status}</td>
                    <td data-label="Attempts">{row.attempts}</td>
                    <td data-label="Created">
                      {new Date(row.createdAt).toLocaleString()}
                    </td>
                    <td data-label="Submitted or next attempt">
                      {row.sentAt
                        ? new Date(row.sentAt).toLocaleString()
                        : row.status === "PENDING"
                          ? new Date(row.nextAttempt).toLocaleString()
                          : "—"}
                    </td>
                    <td data-label="Details">
                      {row.failure && <p>{row.failure}</p>}
                      {!!row.eligible && (
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() => void retry(row)}
                        >
                          {row.status === "FAILED" ? "Retry now" : "Send now"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.rows.length && <p>No emails match this status.</p>}
          <RecordPagination
            page={data.page}
            size={data.size}
            total={data.total}
            onPage={setPage}
          />
        </>
      ) : (
        <p role="status">Loading email history…</p>
      )}
    </section>
  );
}
