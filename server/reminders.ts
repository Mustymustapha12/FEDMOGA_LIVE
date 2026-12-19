import { activeTable } from "./active-records";
import { setting } from "../app/lib";
import { database, transaction } from "./database";
import { duesConfig } from "./dues";
import { addDays, periodEnd, today, validPlan } from "./calendar";
import {
  eligibleReminder,
  reminderMemberFields,
  type ReminderMember,
} from "./dues-reminder-policy";
import { enqueueDuesReminder } from "./dues-reminders";

export async function scheduleDuesReminders(date = today()) {
  const mode = await setting("paystack_mode", "test");
  const config = await duesConfig();
  if (!config.collecting) return { eligible: 0 };
  let queued = 0;
  let after = "";
  for (;;) {
    const { results } = await database()
      .prepare(
        `SELECT ${reminderMemberFields}
      FROM ${activeTable("member")} members WHERE mode=? AND enabled=1 AND email_verified_at IS NOT NULL AND id>? ORDER BY id LIMIT 100`,
      )
      .bind(mode, after)
      .all<ReminderMember>();
    if (!results.length) break;
    await transaction(async (db) => {
      for (const member of results) {
        const recipient = eligibleReminder(member, config, date);
        if (!recipient) continue;
        const plan = validPlan(member.preferred_plan)
          ? member.preferred_plan
          : "monthly";
        const due =
          member.paid_until ||
          periodEnd(
            [member.created_at.slice(0, 10), config.startsOn!].sort()[1],
            plan,
          );
        if (![1, 7, 30].some((days) => addDays(due, days) === date)) continue;
        if (
          await enqueueDuesReminder(
            db,
            recipient,
            "Scheduler",
            "scheduled",
            date,
          )
        )
          queued++;
      }
    });
    after = results[results.length - 1].id;
    if (results.length < 100) break;
  }
  return { eligible: queued };
}
