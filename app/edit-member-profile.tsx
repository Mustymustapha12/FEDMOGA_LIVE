"use client";

import { useEffect, useState } from "react";
import type { Field } from "./form-config";
type Profile = {
  fields: Field[];
  answers: Record<string, string>;
  contacts: { kind: string; value: string }[];
};

async function request(body?: object) {
  const response = await fetch(
    "/api/member/profile",
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Profile could not be saved.");
  return result;
}
export default function EditMemberProfile({
  onSaved,
}: {
  onSaved: () => void;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    request()
      .then(setProfile)
      .catch((failure) => setError(String(failure)));
  }, []);
  async function save(input: object) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request(input);
      setNotice(result.message);
      setProfile(await request());
      onSaved();
      return true;
    } catch (failure) {
      setError(String(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {notice && (
        <div className="alert alert-success" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      {profile && (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const answers = Object.fromEntries(
                [...form.entries()].filter(
                  ([key, value]) =>
                    value !== String(profile.answers[key] ?? ""),
                ),
              );
              if (Object.keys(answers).length)
                void save({ action: "update", answers });
              else setNotice("Your profile is already up to date.");
            }}
          >
            <h3>Edit personal details</h3>
            {profile.fields.map((field) => (
              <label key={field.id}>
                {field.label}
                {field.type === "textarea" ? (
                  <textarea
                    name={field.id}
                    defaultValue={profile.answers[field.id]}
                  />
                ) : (
                  <input
                    name={field.id}
                    type={
                      ["date", "number"].includes(field.type)
                        ? field.type
                        : "text"
                    }
                    defaultValue={profile.answers[field.id]}
                  />
                )}
              </label>
            ))}
            <button disabled={busy}>Save personal details</button>
          </form>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const fields = new FormData(form);
              if (
                await save({
                  action: "add-contact",
                  kind: fields.get("kind"),
                  value: fields.get("value"),
                })
              )
                form.reset();
            }}
          >
            <h3>Additional contact details</h3>
            <p>
              Additional contacts are unverified and do not change sign-in or
              payment recovery.
            </p>
            {profile.contacts.length > 0 && (
              <ul>
                {profile.contacts.map((c) => (
                  <li key={c.kind + ":" + c.value}>
                    {c.kind} · {c.value}
                  </li>
                ))}
              </ul>
            )}
            <label>
              Contact type
              <select name="kind">
                <option value="email">Email</option>
                <option value="phone">Phone</option>
              </select>
            </label>
            <label>
              Email or phone number
              <input name="value" required maxLength={255} />
            </label>
            <button disabled={busy}>Add contact</button>
          </form>
        </>
      )}
    </>
  );
}
