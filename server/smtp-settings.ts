import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { audit, database, transaction } from "./database";
import type { Admin } from "./auth";
import { digest, HttpError, validEmail } from "./security";

const configKey = "smtp_configuration";
const testKey = "smtp_connection_test";
const aad = Buffer.from("FEDMOGA SMTP v1");

export type SmtpConfig = {
  host: string;
  port: number;
  encryption: "tls" | "starttls";
  username: string;
  password: string;
  senderName: string;
  senderEmail: string;
};
type Stored = { revision: string; cipher: string };
type TestStatus = {
  revision: string;
  status: "verified" | "failed";
  testedAt: string;
  lastSuccessfulTest: string | null;
};

function keys() {
  const active = process.env.FEDMOGA_SMTP_ENCRYPTION_KEY;
  const previous = process.env.FEDMOGA_SMTP_PREVIOUS_ENCRYPTION_KEY;
  const appKey = process.env.FEDMOGA_ENCRYPTION_KEY?.toLowerCase();
  if (
    !active ||
    !/^[a-f0-9]{64}$/i.test(active) ||
    active.toLowerCase() === appKey ||
    (previous &&
      (!/^[a-f0-9]{64}$/i.test(previous) || previous.toLowerCase() === appKey))
  ) {
    throw new HttpError(
      "Configure an independent SMTP encryption key on the server.",
      503,
    );
  }
  return [active, previous]
    .filter((key): key is string => !!key)
    .map((key) => Buffer.from(key, "hex"));
}

function seal(config: SmtpConfig) {
  const [key] = keys();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(config), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

function open(ciphertext: string) {
  const bytes = Buffer.from(ciphertext, "base64");
  for (const key of keys()) {
    try {
      const cipher = createDecipheriv(
        "aes-256-gcm",
        key,
        bytes.subarray(0, 12),
      );
      cipher.setAAD(aad);
      cipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([
          cipher.update(bytes.subarray(28)),
          cipher.final(),
        ]).toString("utf8"),
      ) as SmtpConfig;
    } catch {
      // Try the previous key during an operator-managed rotation.
    }
  }
  throw new HttpError(
    "Saved SMTP settings could not be decrypted. Check the server's SMTP encryption keys.",
    503,
  );
}

function allowed(config: { host: string; port: number }) {
  const endpoint = config.host.toLowerCase() + ":" + config.port;
  const endpoints = (process.env.FEDMOGA_SMTP_ALLOWED_ENDPOINTS || "")
    .toLowerCase()
    .split(",")
    .map((value) => value.trim());
  if (!endpoints.includes(endpoint))
    throw new HttpError(
      "This SMTP host and port are not approved in the server configuration.",
      400,
    );
}

async function getSetting<T>(name: string, db = database()) {
  const row = await db
    .prepare("SELECT value FROM settings WHERE \`key\`=?")
    .bind(name)
    .first<{ value: string }>();
  return row ? (JSON.parse(row.value) as T) : null;
}
async function saveSetting(
  name: string,
  data: object,
  db: ReturnType<typeof database>,
) {
  await db
    .prepare(
      "INSERT INTO settings(\`key\`,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value)",
    )
    .bind(name, JSON.stringify(data))
    .run();
}

function environmentSmtp() {
  const port = Number(process.env.SMTP_PORT || 465);
  const host = process.env.SMTP_HOST?.trim() || "";
  const username = process.env.SMTP_USER?.trim() || "";
  const password = process.env.SMTP_PASSWORD || "";
  const senderEmail = process.env.SMTP_FROM?.trim() || "";
  const missing = [
    !host && "SMTP_HOST",
    !username && "SMTP_USER",
    !password.trim() && "SMTP_PASSWORD",
    !senderEmail && "SMTP_FROM",
    (!Number.isInteger(port) || port < 1 || port > 65535) && "SMTP_PORT",
  ].filter((value): value is string => !!value);
  const config: SmtpConfig = {
    host,
    port,
    username,
    password,
    senderEmail,
    senderName: "",
    encryption: port === 465 ? "tls" : "starttls",
  };
  return { config: missing.length ? null : config, missing };
}

export async function effectiveSmtp() {
  const hasDatabase =
    process.env.DB_NAME && process.env.DB_USER && process.env.DB_PASSWORD;
  const saved = hasDatabase ? await getSetting<Stored>(configKey) : null;
  if (saved) {
    const config = open(saved.cipher);
    allowed(config);
    return {
      config,
      source: "saved" as const,
      revision: saved.revision,
      missing: [] as string[],
    };
  }
  const { config, missing } = environmentSmtp();
  return {
    config,
    source: "environment" as const,
    revision: "environment",
    missing,
  };
}

export async function smtpSummary() {
  const { config, source, revision } = await effectiveSmtp();
  const test = await getSetting<TestStatus>(testKey);
  const status = test?.revision === revision ? test : null;
  return {
    source,
    configured: !!config,
    connectionStatus: status?.status ?? ("untested" as const),
    lastSuccessfulTest: status?.lastSuccessfulTest ?? null,
    testedAt: status?.testedAt ?? null,
    host: config?.host ?? "",
    port: config?.port ?? 465,
    encryption: config?.encryption ?? "tls",
    senderName: config?.senderName ?? "",
    senderEmail: validEmail(config?.senderEmail)
      ? (config?.senderEmail ?? "")
      : "",
    savedCredentials: source === "saved",
  };
}

export function smtpCandidate(
  input: Record<string, unknown>,
  retained: SmtpConfig | null,
) {
  const field = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";
  const host = field(input.host).toLowerCase();
  const port = Number(input.port);
  const encryption = input.encryption;
  const senderName = field(input.senderName);
  const senderEmail = field(input.senderEmail);
  const submittedUsername = field(input.username);
  const submittedPassword =
    typeof input.password === "string" ? input.password : "";
  if (
    !host ||
    host.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host)
  )
    throw new HttpError("Enter an SMTP hostname or IPv4 address.");
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    (encryption !== "tls" && encryption !== "starttls")
  )
    throw new HttpError("Choose a valid SMTP port and TLS setting.");
  if (
    !validEmail(senderEmail) ||
    !senderName ||
    senderName.length > 120 ||
    /[\x00-\x1f\x7f]/.test(senderName)
  )
    throw new HttpError("Enter a sender name and valid sender email.");
  if (
    (!retained ||
      retained.host !== host ||
      retained.port !== port ||
      retained.encryption !== encryption) &&
    (!submittedUsername || !submittedPassword)
  )
    throw new HttpError("Enter both credentials for a new SMTP endpoint.");
  if (
    submittedUsername &&
    retained &&
    submittedUsername !== retained.username &&
    !submittedPassword
  )
    throw new HttpError("Enter the password for the new SMTP username.");
  const username = submittedUsername || retained?.username || "";
  const password = submittedPassword || retained?.password || "";
  if (
    !username ||
    !password.trim() ||
    username.length > 255 ||
    password.length > 1024 ||
    /[\x00-\x1f\x7f]/.test(username + password)
  )
    throw new HttpError("Enter valid SMTP credentials.");
  const config: SmtpConfig = {
    host,
    port,
    encryption,
    senderName,
    senderEmail,
    username,
    password,
  };
  allowed(config);
  return { config, cipher: seal(config) };
}

export async function recordSmtpResult(
  actor: Admin,
  expectedRevision: string,
  verified: boolean,
  cipher?: string,
) {
  await transaction(
    async (db) => {
      const current = await db
        .prepare(
          "SELECT role,active,auth_version FROM admins WHERE id=? FOR UPDATE",
        )
        .bind(actor.id)
        .first<Admin>();
      if (
        !current?.active ||
        current.role !== "SUPER_ADMIN" ||
        current.auth_version !== actor.auth_version
      )
        throw new HttpError(
          "Your Super Admin permissions changed. Sign in again.",
          403,
        );
      const saved = await getSetting<Stored>(configKey, db);
      if ((saved?.revision ?? "environment") !== expectedRevision)
        throw new HttpError(
          "SMTP settings changed during the test. Reload and try again.",
          409,
        );
      const previous = await getSetting<TestStatus>(testKey, db);
      const revision = cipher ? randomUUID() : expectedRevision;
      const testedAt = new Date().toISOString();
      if (cipher) await saveSetting(configKey, { revision, cipher }, db);
      await saveSetting(
        testKey,
        {
          revision,
          testedAt,
          status: verified ? "verified" : "failed",
          lastSuccessfulTest: verified
            ? testedAt
            : previous?.revision === revision
              ? previous.lastSuccessfulTest
              : null,
        },
        db,
      );
      await audit(
        actor.email,
        cipher
          ? "smtp.save.succeeded"
          : verified
            ? "smtp.test.succeeded"
            : "smtp.test.failed",
        "",
        db,
      );
    },
    "fedmoga:smtp:" + digest(process.env.DB_NAME || "").slice(0, 32),
  );
}
