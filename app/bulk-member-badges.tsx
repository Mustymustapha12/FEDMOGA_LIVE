"use client";

import { useState } from "react";

type Preview = {
  mode: string;
  total: number;
  token: string;
  recipients: { id: string; name: string; email: string }[];
};

async function request(body: Record<string, unknown>) {
  const response = await fetch("/api/admin/members/badge/bulk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || "Unable to process badge emails.");
  return result;
}

export default function BulkMemberBadges() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadPreview() {
    setBusy(true);
    setError("");
    setNotice("");
    setConfirmed(false);
    setPreview(null);
    try {
      setPreview(await request({ action: "preview" }));
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function queueBatch() {
    if (!preview || !confirmed || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await request({
        action: "confirm",
        confirmed: true,
        token: preview.token,
      });
      setNotice(
        `${result.queued} badge emails queued. ${result.skipped} already included or no longer eligible.`,
      );
      setPreview(null);
      setConfirmed(false);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h3>Bulk membership badges</h3>
      <p>
        Review up to 50 eligible recipients at a time. Each member receives
        their own PDF.
      </p>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => void loadPreview()}
      >
        Preview next batch
      </button>
      {preview &&
        (preview.recipients.length ? (
          <>
            <p>
              {preview.recipients.length} in this{" "}
              {preview.mode === "live" ? "live" : "test"} batch ·{" "}
              {preview.total} eligible for bulk email
            </p>
            <ul
              className="record-scroll"
              tabIndex={0}
              aria-label="Badge email recipients"
            >
              {preview.recipients.map((member) => (
                <li key={member.id}>
                  {member.name} · {member.email}
                </li>
              ))}
            </ul>
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy}
                onChange={(event) => setConfirmed(event.target.checked)}
              />{" "}
              I reviewed these recipients.
            </label>
            <button
              type="button"
              disabled={busy || !confirmed}
              onClick={() => void queueBatch()}
            >
              Queue badge emails
            </button>
          </>
        ) : (
          <p>No eligible members remain for bulk email in this mode.</p>
        ))}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
