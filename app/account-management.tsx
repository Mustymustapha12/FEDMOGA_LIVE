"use client";

import RecordPagination from "./record-pagination";
import { useEffect, useState } from "react";
import { reportSequence } from "./report-data";
import { RecordDialog } from "./admin-record-view";
import { DeleteEntryButton } from "./recycle-bin";
import type { MemberList } from "../server/membership-admin";

export function DeactivateAccountButton({
  id,
  email,
  name,
  role,
  type,
  onSuccess,
}: {
  id: string;
  email: string;
  name?: string;
  role: string;
  type: "admin" | "member";
  onSuccess: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button
        className="secondary"
        onClick={() => {
          setConfirmation("");
          setError("");
          setOpen(true);
        }}
      >
        Deactivate account
      </button>
      {open && (
        <RecordDialog
          title="Confirm account deactivation"
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          <p>
            <strong>{name || email}</strong>
            {name ? " · " + email : ""} · {role}
          </p>
          <p>
            Sign-in access and existing credentials will be revoked.
            Registration and financial records will remain accessible to
            administrators.
          </p>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              setError("");
              try {
                const response = await fetch("/api/admin/accounts", {
                  method: "DELETE",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ type, id, confirmation }),
                });
                const data = await response.json();
                if (!response.ok)
                  throw new Error(data.error || "Account deactivation failed.");
                setOpen(false);
                onSuccess();
              } catch (failure) {
                setError(
                  failure instanceof Error
                    ? failure.message
                    : "Account deactivation failed.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Type {email} to confirm
              <input
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="off"
                required
              />
            </label>
            <button
              className="primary"
              disabled={busy || confirmation !== email}
            >
              {busy ? "Deactivating…" : "Confirm deactivation"}
            </button>
          </form>
          {error && <p role="alert">{error}</p>}
        </RecordDialog>
      )}
    </>
  );
}

export default function MemberAccounts({ actorEmail }: { actorEmail: string }) {
  const [draft, setDraft] = useState("");
  const [email, setEmail] = useState("");
  const [direction, setDirection] = useState("asc");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<MemberList | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(
      "/api/admin/members/list?" +
        new URLSearchParams({ page: String(page), email, direction }),
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error || "Could not load member accounts.");
        if (!controller.signal.aborted) setData(data);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(String(error));
      });
    return () => controller.abort();
  }, [email, page, revision, direction]);
  function reload() {
    setError("");
    setData(null);
    setRevision((n) => n + 1);
  }
  return (
    <section className="section">
      <h2>
        Member accounts{" "}
        {data && <small>· {data.mode === "live" ? "Live" : "Test"}</small>}
      </h2>
      <form
        className="button-row"
        onSubmit={(event) => {
          event.preventDefault();
          setEmail(draft.trim());
          setPage(1);
          reload();
        }}
      >
        <label>
          Search member email
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={255}
          />
        </label>
        <label>
          Sort order
          <select
            value={direction}
            onChange={(event) => {
              setDirection(event.target.value);
              setPage(1);
              reload();
            }}
          >
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
        </label>
        <button className="secondary">Search</button>
      </form>
      {message && <p role="status">{message}</p>}
      {error ? (
        <p role="alert">{error}</p>
      ) : data ? (
        <>
          <p>{data.total} matching accounts</p>
          {!data.members.length ? (
            <p>No member accounts match.</p>
          ) : (
            <div
              className="table-wrap record-scroll"
              role="region"
              aria-label="Matching member accounts"
              tabIndex={0}
            >
              <table className="membership-table">
                <thead>
                  <tr>
                    <th className="serial-number" scope="col">
                      S/N
                    </th>
                    <th>Account</th>
                    <th>Role</th>
                    <th>Sign-in access</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.members.map((m, index) => (
                    <tr key={m.id}>
                      <td className="serial-number" data-label="S/N">
                        {reportSequence(
                          (data.page - 1) * data.size + index,
                          Number(data.total),
                          direction,
                        )}
                      </td>
                      <td data-label="Account">
                        <strong>{m.name}</strong>
                        <br />
                        {m.email}
                      </td>
                      <td data-label="Role">Member</td>
                      <td data-label="Sign-in access">
                        {m.enabled ? "Enabled" : "Disabled"}
                      </td>
                      <td data-label="Action">
                        {m.email.toLowerCase() !== actorEmail.toLowerCase() && (
                          <DeleteEntryButton
                            kind="member"
                            id={m.id}
                            label={m.name}
                            onArchived={() => {
                              setPage(1);
                              reload();
                            }}
                          />
                        )}
                        {m.enabled &&
                          m.email.toLowerCase() !==
                            actorEmail.toLowerCase() && (
                            <DeactivateAccountButton
                              id={m.id}
                              email={m.email}
                              name={m.name}
                              role="Member"
                              type="member"
                              onSuccess={() => {
                                setMessage(
                                  m.email +
                                    " was deactivated. Historical records were preserved.",
                                );
                                reload();
                              }}
                            />
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <RecordPagination
            page={data.page}
            size={data.size}
            total={Number(data.total)}
            onPage={(next) => {
              setPage(next);
              reload();
            }}
          />
        </>
      ) : (
        <p role="status">Loading member accounts…</p>
      )}
    </section>
  );
}
