"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { DuplicateReview } from "../server/registration-duplicates";

type Pair = DuplicateReview["pairs"][number];
export type ReviewRecordKey =
  { registrationId: string } | { paymentId: string };

const outcomeLabels = {
  same_person: "Same person",
  different_people: "Different people",
  uncertain: "Cannot reliably link",
};
const date = (value: string) => value.slice(0, 10);

function ReviewRecord({
  record,
  heading,
  onView,
}: {
  record: Pair["first"];
  heading: string;
  onView: (key: ReviewRecordKey) => void;
}) {
  return (
    <div>
      <h4>{heading}</h4>
      <p>
        <strong>{record.name}</strong>
        <br />
        {record.email}
        <br />
        {record.phone}
      </p>
      <p>
        {record.registrationNumber || "No registration number"}
        <br />
        {record.registeredAt
          ? "Registered " + date(record.registeredAt)
          : "Payment recorded " + date(record.paymentAt)}
        <br />
        {record.completed
          ? "Completed"
          : record.paymentStatus === "SUCCESS"
            ? "Paid — finish registration"
            : "Incomplete"}
      </p>
      <p>
        {record.method} ·{" "}
        {record.paymentStatus === "SUCCESS"
          ? "Paid"
          : record.paymentStatus === "PENDING"
            ? "Pending payment"
            : record.paymentStatus}
        <br />
        Reference {record.reference}
      </p>
      <p>
        {record.member
          ? `Member account ${record.member.email} (${record.member.enabled ? "enabled" : "disabled"})`
          : "No linked member account"}
      </p>
      <button
        className="secondary"
        onClick={() =>
          onView(
            record.registrationId
              ? { registrationId: record.registrationId }
              : { paymentId: record.paymentId },
          )
        }
      >
        View {record.name}
      </button>
    </div>
  );
}

function ReviewPair({
  pair,
  onView,
  onSave,
}: {
  pair: Pair;
  onView: (key: ReviewRecordKey) => void;
  onSave: (pair: Pair, outcome: string) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const outcome = String(
      new FormData(event.currentTarget).get("outcome") || "",
    );
    if (!outcome) return;
    setSaving(true);
    setMessage("");
    try {
      await onSave(pair, outcome);
      setMessage("Review recorded.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not record the review.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="card duplicate-pair">
      <h3>
        {pair.reasons.some(({ kind }) => kind === "email" || kind === "phone")
          ? "Exact contact match"
          : "Possible personal details match"}
      </h3>
      <ul>
        {pair.reasons.map(({ kind, value }) => (
          <li key={kind + ":" + (value ?? "")}>
            {kind === "email"
              ? "Matching email " + value
              : kind === "phone"
                ? "Matching phone " + value
                : kind === "birthDate"
                  ? "Matching name and date of birth"
                  : "Matching name and graduation year"}
          </li>
        ))}
      </ul>
      <div className="duplicate-records">
        <ReviewRecord
          record={pair.first}
          heading="Earliest record"
          onView={onView}
        />
        <ReviewRecord
          record={pair.second}
          heading="Potential duplicate"
          onView={onView}
        />
      </div>
      <p>
        {pair.review
          ? `Latest review: ${outcomeLabels[pair.review.outcome]} · ${pair.review.actor} · ${date(pair.review.date)}`
          : "No review outcome recorded"}
      </p>
      <form className="button-row" onSubmit={submit}>
        <label>
          Review outcome
          <select
            name="outcome"
            defaultValue={pair.review?.outcome ?? ""}
            required
          >
            <option value="">Select outcome</option>
            {Object.entries(outcomeLabels).map(([outcome, label]) => (
              <option key={outcome} value={outcome}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="secondary" disabled={saving}>
          Save review
        </button>
      </form>
      {message && <p role="status">{message}</p>}
    </article>
  );
}

const endpoint = "/api/admin/registrations/duplicates";

export default function DuplicateReviewPanel({
  initialMode,
  onView,
}: {
  initialMode: string;
  onView: (key: ReviewRecordKey) => void;
}) {
  const [mode, setMode] = useState(initialMode === "live" ? "live" : "test");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<DuplicateReview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint + "?" + new URLSearchParams({ mode, page: String(page) }), {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw new Error(body.error || "Could not load duplicate review.");
        if (!controller.signal.aborted) setResult(body);
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [mode, page, revision]);

  function navigate(next: number) {
    setResult(null);
    setError("");
    setPage(next);
  }

  async function save(pair: Pair, outcome: string) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        first: pair.first.paymentId,
        second: pair.second.paymentId,
        outcome,
      }),
    });
    if (!response.ok)
      throw new Error(
        (await response.json()).error || "Could not record the review.",
      );
    setRevision((value) => value + 1);
  }

  return (
    <section className="section">
      <h2>Review possible duplicates</h2>
      <p>
        Exact contact matches can be shared by different people. Review the
        original records before recording an outcome. Unsaved bank transfers are
        only available in the manual approval preview.
      </p>
      <label>
        Payment mode
        <select
          value={mode}
          onChange={(event) => {
            setMode(event.target.value);
            navigate(1);
          }}
        >
          <option value="test">Test</option>
          <option value="live">Live</option>
        </select>
      </label>
      {error ? (
        <p role="alert">{error}</p>
      ) : !result ? (
        <p role="status">Checking registration records…</p>
      ) : (
        <>
          {result.pairs.length ? (
            result.pairs.map((pair) => (
              <ReviewPair
                key={pair.id}
                pair={pair}
                onSave={save}
                onView={onView}
              />
            ))
          ) : (
            <p>No matching records found.</p>
          )}
          {result.total > result.size && (
            <div className="toolbar">
              <span>
                Page {result.page} of {Math.ceil(result.total / result.size)}
              </span>
              <div className="button-row">
                <button
                  className="secondary"
                  disabled={page === 1}
                  onClick={() => navigate(page - 1)}
                >
                  Previous
                </button>
                <button
                  className="secondary"
                  disabled={page * result.size >= result.total}
                  onClick={() => navigate(page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
