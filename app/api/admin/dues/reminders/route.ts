import { errorResponse, requireAdmin } from "../../../../lib";
import {
  confirmReminder,
  prepareReminder,
  reminderHistory,
} from "../../../../../server/dues-reminders";
import { HttpError, readJson } from "../../../../../server/security";

const headers = { "Cache-Control": "no-store" };
export async function GET(req: Request) {
  try {
    await requireAdmin();
    return Response.json(await reminderHistory(new URL(req.url).searchParams), {
      headers,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(req: Request) {
  try {
    const actor = await requireAdmin();
    const input = await readJson(req);
    if (input.action === "preview")
      return Response.json(await prepareReminder(actor, input), { headers });
    if (input.action === "confirm")
      return Response.json(await confirmReminder(actor, input), { headers });
    throw new HttpError("Choose a reminder action.");
  } catch (error) {
    return errorResponse(error);
  }
}
