"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { smtpSummary } from "../server/smtp-settings";

type Summary = Awaited<ReturnType<typeof smtpSummary>>;
const path = "/api/admin/email/smtp";
const statusLabels = {
  untested: "Untested",
  verified: "Verified",
  failed: "Last connection test failed",
};

export default function SmtpAdmin() {
  const [config, setConfig] = useState<Summary | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    error: boolean;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(path, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error || "Could not load SMTP settings.");
        if (!controller.signal.aborted) setConfig(data);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setFeedback({ message: String(error), error: true });
      });
    return () => controller.abort();
  }, []);
  async function submit(
    action: "save" | "test" | "send",
    fields: Record<string, unknown> = {},
  ) {
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, action }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "SMTP action failed.");
      setConfig(data);
      if (action === "save") setRevision((n) => n + 1);
      setFeedback({
        message:
          action === "save"
            ? "SMTP settings verified and saved."
            : action === "test"
              ? "SMTP connection verified."
              : "Test message accepted by the mail server.",
        error: false,
      });
    } catch (error) {
      setFeedback({
        message: error instanceof Error ? error.message : "SMTP action failed.",
        error: true,
      });
      if (action === "test") {
        try {
          const refreshed = await fetch(path, { cache: "no-store" });
          if (refreshed.ok) setConfig(await refreshed.json());
        } catch {
          /* Keep the action error visible. */
        }
      }
    } finally {
      setBusy(false);
    }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit("save", Object.fromEntries(new FormData(event.currentTarget)));
  }
  return (
    <section className="card smtp-admin">
      <h2>SMTP configuration</h2>
      {feedback && (
        <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>
      )}
      {config ? (
        <>
          <p>
            Connection status{" "}
            <strong>{statusLabels[config.connectionStatus]}</strong>
            <br />
            Last successful connection test{" "}
            {config.lastSuccessfulTest
              ? new Date(config.lastSuccessfulTest).toLocaleString("en-NG", {
                  timeZone: "Africa/Lagos",
                }) + " (Lagos)"
              : "—"}
            <br />
            {config.source === "saved"
              ? "Using saved SMTP settings."
              : config.configured
                ? "Using server environment settings."
                : "SMTP is not configured."}
          </p>
          <form onSubmit={save} key={revision} autoComplete="off">
            <fieldset disabled={busy}>
              <legend>Connection and sender</legend>
              <div className="membership-filter-fields">
                <label>
                  SMTP host
                  <input
                    name="host"
                    required
                    defaultValue={config.host}
                    maxLength={253}
                  />
                </label>
                <label>
                  SMTP port
                  <input
                    name="port"
                    required
                    type="number"
                    min={1}
                    max={65535}
                    defaultValue={config.port}
                  />
                </label>
                <label>
                  Encryption
                  <select
                    aria-label="Encryption"
                    name="encryption"
                    defaultValue={config.encryption}
                  >
                    <option value="tls">SSL/TLS</option>
                    <option value="starttls">STARTTLS</option>
                  </select>
                </label>
                <label>
                  SMTP username
                  <input
                    name="username"
                    autoComplete="off"
                    maxLength={255}
                    placeholder={
                      config.savedCredentials ? "Saved username" : undefined
                    }
                  />
                </label>
                <label>
                  SMTP password
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    maxLength={1024}
                    placeholder={
                      config.savedCredentials ? "••••••••" : undefined
                    }
                  />
                </label>
                <label>
                  Sender name
                  <input
                    name="senderName"
                    required
                    defaultValue={config.senderName}
                    maxLength={120}
                  />
                </label>
                <label>
                  Sender email
                  <input
                    name="senderEmail"
                    required
                    type="email"
                    defaultValue={config.senderEmail}
                    maxLength={255}
                  />
                </label>
              </div>
              {config.savedCredentials && (
                <p>
                  Leave credential fields blank to keep the saved credentials
                  for this endpoint.
                </p>
              )}
              <button className="primary">Verify and save settings</button>
            </fieldset>
          </form>
          <hr />
          <button
            className="secondary"
            disabled={busy || !config.configured}
            onClick={() => submit("test")}
          >
            Test SMTP connection
          </button>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit("send", {
                recipient: new FormData(event.currentTarget).get("recipient"),
              });
            }}
          >
            <label>
              Test recipient email
              <input name="recipient" type="email" maxLength={255} required />
            </label>
            <button className="secondary" disabled={busy || !config.configured}>
              Send test email
            </button>
          </form>
        </>
      ) : (
        !feedback && <p role="status">Loading SMTP settings…</p>
      )}
    </section>
  );
}
