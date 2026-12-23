"use client";

import RecordPagination from "./record-pagination";

import { useEffect, useState, type FormEvent } from "react";
import type { DuplicateReview } from "../server/registration-duplicates";

type Pair = DuplicateReview["pairs"][number];
type Merge = {
  primary: string;
  fields: Pair["fields"][number];
  confirmed: boolean;
};
const fieldNames: Record<string, string> = {
  fullName: "Full name",
  email: "Email",
  phone: "Phone",
  dob: "Date of birth",
  year: "Graduation year",
};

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
  labels,
}: {
  pair: Pair;
  onView: (key: ReviewRecordKey) => void;
  onSave: (pair: Pair, outcome: string, merge?: Merge) => Promise<void>;
  labels: Record<string, string>;
}) {
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<string>(pair.review?.outcome ?? "");
  const [primary, setPrimary] = useState("");
  const [fields, setFields] = useState<Merge["fields"]>({});
  const [confirmed, setConfirmed] = useState(false);
  const fieldKeys = [
    ...new Set(pair.fields.flatMap((record) => Object.keys(record))),
  ];
  const combined =
    pair.groups[0] && pair.groups[0].primary === pair.groups[1]?.primary
      ? pair.groups[0]
      : null;
  function selectPrimary(id: string) {
    setPrimary(id);
    const selected = id === pair.first.paymentId ? 0 : 1;
    setFields({ ...pair.fields[1 - selected], ...pair.fields[selected] });
    setConfirmed(false);
  }
  function changeField(key: string, value: string | boolean) {
    setFields((previous) => ({ ...previous, [key]: value }));
    setConfirmed(false);
  }
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!outcome) return;
    setSaving(true);
    setMessage("");
    try {
      await onSave(
        pair,
        outcome,
        outcome === "same_person" ? { primary, fields, confirmed } : undefined,
      );
      setConfirmed(false);
      setMessage(
        outcome === "same_person"
          ? "Combined record saved."
          : "Review recorded.",
      );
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
      {pair.groupSize > 2 && (
        <p>
          {pair.groupSize} linked candidates. Review the displayed pair to
          continue resolving this group.
        </p>
      )}
      {pair.groupSize > 2 && (
        <ul aria-label="All candidates in this group">
          {pair.candidates.map((candidate) => (
            <li key={candidate.paymentId}>
              <button
                type="button"
                className="secondary"
                onClick={() => onView({ paymentId: candidate.paymentId })}
              >
                {candidate.name}
              </button>
            </li>
          ))}
        </ul>
      )}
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
      {combined && (
        <p>
          <strong>Combined record</strong> · {String(combined.profile.fullName)}{" "}
          · Last updated by {combined.actor} on {date(combined.date)}{" "}
          <button
            className="secondary"
            onClick={() => onView({ paymentId: combined.primary })}
          >
            Open combined record
          </button>
        </p>
      )}
      {pair.history.length > 0 && (
        <details>
          <summary>Review history</summary>
          <ol>
            {pair.history.map((review, index) => (
              <li key={index}>
                {outcomeLabels[review.outcome]} · {review.actor} ·{" "}
                <time dateTime={review.date}>
                  {new Date(review.date).toLocaleString("en-NG", {
                    timeZone: "Africa/Lagos",
                  })}
                </time>
              </li>
            ))}
          </ol>
        </details>
      )}
      <form onSubmit={submit}>
        <label>
          Review outcome
          <select
            name="outcome"
            value={outcome}
            onChange={(event) => {
              setOutcome(event.target.value);
              setConfirmed(false);
            }}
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
        {outcome === "same_person" && (
          <>
            <p>
              The combined details are for administrative review. The original
              registrations, login accounts, payments and dues stay linked to
              their original records.
            </p>
            <label>
              Primary record
              <select
                required
                value={primary}
                onChange={(event) => selectPrimary(event.target.value)}
              >
                <option value="">Choose the primary record</option>
                <option value={pair.first.paymentId}>
                  {pair.first.name} ·{" "}
                  {pair.first.registrationNumber || pair.first.reference}{" "}
                  (earliest)
                </option>
                <option value={pair.second.paymentId}>
                  {pair.second.name} ·{" "}
                  {pair.second.registrationNumber || pair.second.reference}{" "}
                  (potential duplicate)
                </option>
              </select>
            </label>
            {primary && (
              <>
                <fieldset className="record-section" disabled={saving}>
                  <legend>Details to retain in the combined record</legend>
                  {fieldKeys.map((key) => {
                    const label = labels[key] || fieldNames[key] || key;
                    const value = fields[key];
                    return (
                      <fieldset key={key} className="record-section">
                        <legend>{label}</legend>
                        <div className="button-row">
                          {pair.fields.map((source, index) =>
                            source[key] === undefined ? null : (
                              <button
                                type="button"
                                className="secondary"
                                key={index}
                                onClick={() => changeField(key, source[key])}
                              >
                                Use {index === 0 ? "earliest" : "duplicate"}:{" "}
                                {typeof source[key] === "boolean"
                                  ? source[key]
                                    ? "Yes"
                                    : "No"
                                  : source[key] || "Blank"}
                              </button>
                            ),
                          )}
                        </div>
                        <label>
                          Combined {label}
                          {typeof value === "boolean" ? (
                            <select
                              value={String(value)}
                              onChange={(event) =>
                                changeField(key, event.target.value === "true")
                              }
                            >
                              <option value="true">Yes</option>
                              <option value="false">No</option>
                            </select>
                          ) : (
                            <input
                              type={
                                key === "email"
                                  ? "email"
                                  : key === "phone"
                                    ? "tel"
                                    : "text"
                              }
                              required={["fullName", "email", "phone"].includes(
                                key,
                              )}
                              value={value ?? ""}
                              maxLength={
                                key === "fullName"
                                  ? 160
                                  : key === "email"
                                    ? 255
                                    : key === "phone"
                                      ? 30
                                      : 4000
                              }
                              onChange={(event) =>
                                changeField(key, event.target.value)
                              }
                            />
                          )}
                        </label>
                      </fieldset>
                    );
                  })}
                </fieldset>
                <label>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(event) => setConfirmed(event.target.checked)}
                  />{" "}
                  I confirm these records belong to the same person and have
                  reviewed the combined details.
                </label>
              </>
            )}
          </>
        )}
        <button
          type="submit"
          className="secondary"
          disabled={
            saving ||
            !outcome ||
            (outcome === "same_person" && (!primary || !confirmed))
          }
        >
          {outcome === "same_person" ? "Save combined record" : "Save review"}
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
  labels,
}: {
  initialMode: string;
  labels: Record<string, string>;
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

  async function save(pair: Pair, outcome: string, merge?: Merge) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        first: pair.first.paymentId,
        second: pair.second.paymentId,
        outcome,
        ...merge,
        expected: pair.groups.map((group) =>
          group ? group.primary + ":" + group.date : null,
        ),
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
      <h2>Review Duplicates</h2>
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
            <div
              className="record-scroll"
              role="region"
              aria-label="Potential duplicates"
              tabIndex={0}
            >
              {result.pairs.map((pair) => (
                <ReviewPair
                  key={pair.id}
                  pair={pair}
                  labels={labels}
                  onSave={save}
                  onView={onView}
                />
              ))}
            </div>
          ) : (
            <p>No matching records found.</p>
          )}
          <RecordPagination
            page={result.page}
            size={result.size}
            total={result.total}
            onPage={navigate}
          />
        </>
      )}
    </section>
  );
}
