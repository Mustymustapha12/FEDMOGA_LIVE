"use client";

import { useEffect, useState } from "react";
import type { RecycleKind } from "../server/active-records";
import type { recycleDetails, recyclePage } from "../server/recycle-bin";
import { RecordDialog } from "./admin-record-view";
import { reportSequence } from "./report-data";
import RecordPagination from "./record-pagination";

const endpoint = "/api/admin/recycle-bin";
const labels: Record<RecycleKind, string> = {
  registration: "Registration",
  member: "Member account",
  payment: "Registration payment",
  dues: "Dues payment",
  transfer: "Bank transfer submission",
  admin: "Administrator account",
};
async function write(
  action: "archive" | "restore" | "release" | "purge" | "erase-member",
  id: string,
  kind?: RecycleKind,
  reference?: string,
) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action,
      id,
      kind,
      reference,
      confirmation: reference,
      confirmed: true,
    }),
  });
  const data = await response.json();
  if (!response.ok)
    throw Error(data.error || "Could not update the recycle bin.");
  return data as { message?: string };
}

export function DeleteEntryButton({
  kind,
  id,
  label,
  onArchived,
}: {
  kind: RecycleKind;
  id: string;
  label: string;
  onArchived: () => void;
}) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await write("archive", id, kind);
      window.dispatchEvent(
        new CustomEvent("fedmoga:notice", {
          detail: "Entry moved to the Recycle Bin.",
        }),
      );
      setOpen(false);
      onArchived();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not delete this entry.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="secondary"
        aria-label={`Delete ${label}`}
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        Delete
      </button>
      {open && (
        <RecordDialog
          title="Move entry to Recycle Bin"
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          <p>
            <strong>
              {labels[kind]} · {label}
            </strong>
          </p>
          {kind === "registration" || kind === "member" ? (
            <p>
              The related registration, member account, payments and dues will
              also be hidden from ordinary lists and reports. The affected
              member will be signed out.
            </p>
          ) : (
            <p>
              This entry will be hidden from ordinary lists, reports and
              exports. It can be restored from the Recycle Bin.
            </p>
          )}
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void confirm()}
          >
            {busy ? "Moving…" : "Confirm delete"}
          </button>
          {error && (
            <div className="alert alert-danger" role="alert">
              <strong>Action needed</strong>
              <p>{error}</p>
            </div>
          )}
        </RecordDialog>
      )}
    </>
  );
}

function formatArchivedAnswers(value: unknown) {
  if (typeof value !== "string") return "—";
  try {
    const answers = JSON.parse(value);
    if (answers && typeof answers === "object" && !Array.isArray(answers))
      return (
        <ul>
          {Object.entries(answers).map(([key, answer]) => (
            <li key={key}>
              <strong>{key}</strong>{" "}
              {typeof answer === "object"
                ? JSON.stringify(answer)
                : String(answer ?? "—")}
            </li>
          ))}
        </ul>
      );
  } catch {}
  return value;
}

export default function RecycleBin({
  superAdmin,
  onRestored,
}: {
  superAdmin: boolean;
  onRestored: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [direction, setDirection] = useState("asc");
  const [page, setPage] = useState(1),
    [revision, setRevision] = useState(0);
  const [data, setData] = useState<Awaited<
    ReturnType<typeof recyclePage>
  > | null>(null);
  const [selected, setSelected] = useState<Awaited<
    ReturnType<typeof recycleDetails>
  > | null>(null);
  const [reference, setReference] = useState("");
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    fetch(
      endpoint +
        "?" +
        new URLSearchParams({ page: String(page), direction, q: query, kind }),
      {
        cache: "no-store",
        signal: abort.signal,
      },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Could not load the Recycle Bin.");
        if (!abort.signal.aborted) setData(body);
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(String(failure));
      });
    return () => abort.abort();
  }, [page, revision, direction, query, kind]);
  async function view(id: string) {
    setError("");
    try {
      const response = await fetch(endpoint + "?id=" + encodeURIComponent(id), {
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok)
        throw Error(body.error || "Could not load the archived entry.");
      setReference("");
      setSelected(body);
    } catch (failure) {
      setError(String(failure));
    }
  }
  async function update(
    action: "restore" | "release" | "purge" | "erase-member",
  ) {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await write(action, selected.id, undefined, reference);
      setSelected(null);
      setData(null);
      setPage(1);
      setRevision((n) => n + 1);
      setNotice(result.message || "Entry restored.");
      onRestored();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }
  const archivedRegistrationNumber = selected?.records.find(
    (row) => row.kind === "registration",
  )?.details.label;
  const canErase =
    superAdmin &&
    selected &&
    (selected.kind === "member" || selected.kind === "registration") &&
    archivedRegistrationNumber &&
    selected.records.some((row) => row.kind === "member");
  return (
    <section>
      <h2>Recycle Bin</h2>
      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setQuery(draft.trim());
        }}
      >
        <label>
          Search archived entries
          <input
            value={draft}
            maxLength={160}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Name, email, phone or reference"
          />
        </label>
        <label>
          Record type
          <select
            value={kind}
            onChange={(event) => {
              setPage(1);
              setKind(event.target.value);
            }}
          >
            <option value="">All record types</option>
            {Object.entries(labels)
              .filter(([key]) => superAdmin || key !== "admin")
              .map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        <button type="submit" className="secondary">
          Search
        </button>
      </form>
      <label>
        Sort order
        <select
          value={direction}
          onChange={(event) => {
            setData(null);
            setPage(1);
            setDirection(event.target.value);
          }}
        >
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      </label>
      {notice && (
        <div className="alert alert-success" role="status">
          <strong>Action complete</strong>
          <p>{notice}</p>
        </div>
      )}
      {error && !selected && (
        <div className="alert alert-danger" role="alert">
          <strong>Action needed</strong>
          <p>{error}</p>
        </div>
      )}
      {!data && !error && <p role="status">Loading archived entries…</p>}
      {data && (
        <>
          <RecordPagination
            page={data.page}
            size={data.size}
            total={data.total}
            onPage={(next) => {
              setData(null);
              setPage(next);
            }}
          />
          {data.rows.length ? (
            <div
              className="table-wrap record-scroll"
              tabIndex={0}
              role="region"
              aria-label="Archived entries"
            >
              <table className="membership-table">
                <thead>
                  <tr>
                    {[
                      "S/N",
                      "Entry",
                      "Archived by",
                      "Date",
                      "Records",
                      "Action",
                    ].map((label) => (
                      <th scope="col" key={label}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, index) => (
                    <tr key={row.id}>
                      <td className="serial-number" data-label="S/N">
                        {reportSequence(
                          (data.page - 1) * data.size + index,
                          data.total,
                          direction,
                        )}
                      </td>
                      <td data-label="Entry">
                        {labels[row.kind]} · {row.label}
                      </td>
                      <td data-label="Archived by">{row.actor}</td>
                      <td data-label="Date">{row.archivedAt.slice(0, 10)}</td>
                      <td data-label="Records">{row.records}</td>
                      <td data-label="Action">
                        <button
                          className="secondary"
                          onClick={() => void view(row.id)}
                        >
                          View / restore
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>The Recycle Bin is empty.</p>
          )}
        </>
      )}
      {selected && (
        <RecordDialog
          title="Archived entry"
          onClose={() => {
            if (!busy) setSelected(null);
          }}
        >
          <p>
            <strong>{selected.label}</strong> · Archived by {selected.actor} on{" "}
            {new Date(selected.archivedAt).toLocaleString()}
          </p>
          {selected.records.map((row) => (
            <details key={row.kind + ":" + row.sourceId} open>
              <summary>
                {labels[row.kind]} · {row.details.label}
              </summary>
              <dl className="record-fields">
                {Object.entries(row.details)
                  .filter(([key]) => key !== "label")
                  .map(([key, value]) => (
                    <div key={key}>
                      <dt>{key.replaceAll("_", " ")}</dt>
                      <dd>
                        {key === "answers"
                          ? formatArchivedAnswers(value)
                          : String(value ?? "—")}
                      </dd>
                    </div>
                  ))}
              </dl>
            </details>
          ))}
          <div className="button-row">
            <a
              className="secondary"
              href={
                endpoint + "?format=csv&id=" + encodeURIComponent(selected.id)
              }
            >
              Export archived entry
            </a>
            <button
              className="primary"
              disabled={busy}
              onClick={() => void update("restore")}
            >
              {busy ? "Restoring…" : "Confirm restore"}
            </button>
          </div>
          {superAdmin &&
            selected.kind === "payment" &&
            selected.records.length === 1 &&
            ["PENDING", "FAILED"].includes(
              String(selected.records[0].details.status),
            ) &&
            !selected.records[0].details.paid_at &&
            !selected.records[0].details.bank_reference && (
              <fieldset disabled={busy}>
                <legend>Unpaid checkout</legend>
                <p>
                  Paystack will verify this attempt before it can be released or
                  removed. Permanent deletion cannot be undone.
                </p>
                <label>
                  Type the Paystack reference to confirm
                  <input
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                    autoComplete="off"
                  />
                </label>
                <div className="button-row">
                  <button
                    type="button"
                    className="secondary"
                    disabled={reference.trim() !== selected.label}
                    onClick={() => void update("release")}
                  >
                    Release unpaid checkout
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={reference.trim() !== selected.label}
                    onClick={() => void update("purge")}
                  >
                    Permanently delete unpaid attempt
                  </button>
                </div>
              </fieldset>
            )}
          {canErase && (
            <fieldset disabled={busy}>
              <legend>Permanently remove personal data</legend>
              <p>
                This erases the member’s personal details and sign-in access.
                Payment amounts, references and audit history are retained. This
                cannot be undone.
              </p>
              <label>
                Type registration number {archivedRegistrationNumber}
                <input
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  autoComplete="off"
                />
              </label>
              <button
                type="button"
                className="secondary"
                disabled={reference.trim() !== archivedRegistrationNumber}
                onClick={() => {
                  if (
                    window.confirm(
                      "Permanently erase this member’s personal data?",
                    )
                  )
                    void update("erase-member");
                }}
              >
                Permanently erase personal data
              </button>
            </fieldset>
          )}
          {error && (
            <div className="alert alert-danger" role="alert">
              <strong>Action needed</strong>
              <p>{error}</p>
            </div>
          )}
        </RecordDialog>
      )}
    </section>
  );
}
