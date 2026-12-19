import { digest, validEmail } from "./security";
import { membershipStatus, today, validPlan } from "./calendar";
import type { duesConfig } from "./dues";

export type ReminderMember = {
  id: string;
  mode: string;
  name: string;
  email: string;
  enabled: number;
  created_at: string;
  paid_until: string | null;
  preferred_plan: string;
};
export const reminderMemberFields =
  "id,mode,name,email,enabled,created_at,paid_until,preferred_plan";
export const reminderPrefix = "dues-reminder-v2:";

export function eligibleReminder(
  member: ReminderMember,
  config: Awaited<ReturnType<typeof duesConfig>>,
  date = today(),
) {
  const plan = validPlan(member.preferred_plan)
    ? member.preferred_plan
    : "monthly";
  const status = membershipStatus(
    member.paid_until,
    member.created_at,
    member.enabled,
    config.graceDays,
    date,
    config.startsOn,
  );
  const amount = config.prices[plan];
  if (
    !config.collecting ||
    !member.enabled ||
    status === "active" ||
    amount <= 0 ||
    !validEmail(member.email)
  )
    return null;
  const recipient = {
    id: member.id,
    mode: member.mode,
    name: member.name,
    email: member.email,
    plan,
    amount,
    dueDate: member.paid_until || null,
  };
  return { ...recipient, fingerprint: digest(JSON.stringify(recipient)) };
}

export type ReminderRecipient = NonNullable<
  ReturnType<typeof eligibleReminder>
>;
