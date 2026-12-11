import { requireAdmin, errorResponse } from "../../../../lib";
import { readJson, HttpError } from "../../../../../server/security";
import {
  approveManualPayments,
  parseManualCsv,
  recordBankSubmission,
  reviewBankSubmission,
  reviewManualEntries,
} from "../../../../../server/manual-payments";
export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const input = await readJson(req);
    if (input.action === "preview") {
      if (admin.role !== "SUPER_ADMIN")
        throw new HttpError("Super Admin access required", 403);
      return Response.json(
        { entries: await reviewManualEntries(parseManualCsv(input.csv)) },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (input.action === "submit-bank") {
      const id = await recordBankSubmission(
        input.entry,
        admin.email,
        input.mode,
      );
      return Response.json(
        { id, message: "Bank transfer recorded and awaiting approval." },
        { status: 201 },
      );
    }
    if (input.action === "reject-bank") {
      if (input.confirmed !== true)
        throw new HttpError("Confirm the rejection");
      return Response.json(
        await reviewBankSubmission(input.id, admin.email, input.mode, "reject"),
      );
    }
    if (input.confirmed !== true)
      throw new HttpError(
        "Confirm that you checked the payment against the bank or Paystack records",
      );
    if (input.action === "approve-bank")
      return Response.json(
        await reviewBankSubmission(
          input.id,
          admin.email,
          input.mode,
          "approve",
        ),
        {
          headers: { "Cache-Control": "no-store" },
        },
      );
    let entries: unknown[];
    if (input.action === "bulk") {
      if (admin.role !== "SUPER_ADMIN")
        throw new HttpError("Super Admin access required", 403);
      if (!Array.isArray(input.entries))
        throw new HttpError("Upload and review a valid CSV first");
      entries = input.entries;
    } else if (input.action === "single") entries = [input.entry];
    else throw new HttpError("Invalid manual payment action");
    return Response.json(
      {
        payments: await approveManualPayments(entries, admin.email, input.mode),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
