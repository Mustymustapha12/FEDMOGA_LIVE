import { errorResponse, setting } from "../../../lib";
import { database, transaction, audit } from "../../../../server/database";
import { activeRecord } from "../../../../server/active-records";
import { requireMember } from "../../../../server/member-auth";
import { defaultSections, validateAnswers } from "../../../../server/form";
import {
  HttpError,
  rateLimit,
  readJson,
  validEmail,
} from "../../../../server/security";
import {
  normalizeRegistrationEmail,
  normalizeRegistrationPhone,
} from "../../../registration-identity";
import type { Section } from "../../../form-config";

async function profileFields(): Promise<Section> {
  const form = await setting("form");
  const sections: Section[] = form
    ? JSON.parse(form).sections
    : defaultSections;
  return {
    title: "Profile",
    fields: sections
      .flatMap((section) => section.fields)
      .filter(
        (field) =>
          !["email", "phone", "whatsapp", "consent"].includes(field.id) &&
          !["email", "tel", "checkbox"].includes(field.type),
      ),
  };
}

export async function GET() {
  try {
    const member = await requireMember();
    const db = database();
    const fields = await profileFields();
    const record = await db
      .prepare("SELECT answers FROM registrations WHERE id=?")
      .bind(member.registration_id)
      .first<{ answers: string }>();
    const answers = JSON.parse(record?.answers || "{}");
    const contacts = await db
      .prepare(
        "SELECT kind,value FROM member_contacts WHERE member_id=? ORDER BY created_at,kind,value",
      )
      .bind(member.id)
      .all();
    return Response.json(
      {
        fields: fields.fields,
        answers: Object.fromEntries(
          fields.fields.map((field) => [
            field.id,
            field.id === "fullName" ? member.name : (answers[field.id] ?? ""),
          ]),
        ),
        contacts: contacts.results,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireMember();
    const input = await readJson(req);
    await rateLimit("member-profile:" + actor.id, 20, 60_000);
    await transaction(async (db) => {
      const member = await db
        .prepare(
          `SELECT id,email,phone,registration_id,auth_version FROM members WHERE id=? AND enabled=1 AND ${activeRecord("member", "members.id")} FOR UPDATE`,
        )
        .bind(actor.id)
        .first<typeof actor>();
      if (!member || member.auth_version !== actor.auth_version)
        throw new HttpError("Sign in again.", 401);
      if (input.action === "add-contact") {
        const kind = input.kind;
        const value =
          kind === "email"
            ? normalizeRegistrationEmail(input.value)
            : normalizeRegistrationPhone(input.value);
        if (!(kind === "email" ? validEmail(value) : kind === "phone" && value))
          throw new HttpError("Enter a valid email or phone number.");
        const primary =
          kind === "email"
            ? normalizeRegistrationEmail(member.email)
            : normalizeRegistrationPhone(member.phone);
        if (value === primary)
          throw new HttpError("This is already your primary contact.", 409);
        const count = await db
          .prepare(
            "SELECT COUNT(*) AS n FROM member_contacts WHERE member_id=? AND kind=?",
          )
          .bind(member.id, kind)
          .first<{ n: number }>();
        if (Number(count?.n ?? 0) >= 10)
          throw new HttpError("You can add up to ten contacts of each type.");
        const result = await db
          .prepare(
            "INSERT IGNORE INTO member_contacts(member_id,kind,value,created_at) VALUES(?,?,?,?)",
          )
          .bind(member.id, kind, value, new Date().toISOString())
          .run();
        if (!result.meta.changes)
          throw new HttpError("This contact already exists.", 409);
        await audit(
          "member:" + actor.id,
          "member.contact.added",
          kind as string,
          db,
        );
        return;
      }
      if (
        input.action !== "update" ||
        !input.answers ||
        typeof input.answers !== "object" ||
        Array.isArray(input.answers)
      )
        throw new HttpError("Invalid profile details.");
      const { fields } = await profileFields();
      const draft = input.answers as Record<string, unknown>;
      const modified = fields.filter((field) => Object.hasOwn(draft, field.id));
      if (Object.keys(draft).length !== modified.length)
        throw new HttpError("Primary contact details cannot be replaced.");
      const validated = validateAnswers(
        [
          {
            title: "Profile",
            fields: [
              ...modified,
              { id: "email", label: "Email", type: "email", required: true },
              {
                id: "consent",
                label: "Consent",
                type: "checkbox",
                required: true,
              },
            ],
          },
        ],
        { ...draft, email: member.email, consent: true },
        member.email,
      );
      const record = await db
        .prepare("SELECT answers FROM registrations WHERE id=? FOR UPDATE")
        .bind(member.registration_id)
        .first<{ answers: string }>();
      if (!record) throw new HttpError("Registration unavailable.", 404);
      const saved = JSON.parse(record.answers);
      for (const field of modified) saved[field.id] = validated[field.id];
      if (typeof validated.fullName === "string") {
        if (!validated.fullName || validated.fullName.length > 160)
          throw new HttpError("Enter a valid name.");
        await db
          .prepare("UPDATE members SET name=? WHERE id=?")
          .bind(validated.fullName, member.id)
          .run();
      }
      await db
        .prepare("UPDATE registrations SET answers=? WHERE id=?")
        .bind(JSON.stringify(saved), member.registration_id)
        .run();
      await audit("member:" + actor.id, "member.profile.updated", actor.id, db);
    });
    return Response.json({
      message:
        input.action === "add-contact" ? "Contact added." : "Profile saved.",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
