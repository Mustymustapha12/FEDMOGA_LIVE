import { paystackKey } from "../app/lib";
import { HttpError } from "./security";

export async function verifyUnpaidCheckout(
  reference: string,
  mode: "test" | "live",
  hasCheckout: boolean,
) {
  if (mode !== "test" && mode !== "live")
    throw new HttpError("Unknown checkout mode.", 409);
  const key = await paystackKey(mode);
  let response: Response;
  let result;
  try {
    response = await fetch(
      "https://api.paystack.co/transaction/verify/" +
        encodeURIComponent(reference),
      {
        headers: { Authorization: "Bearer " + key },
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      },
    );
    result = await response.json();
  } catch {
    throw new HttpError(
      "Paystack verification is unavailable. Try again later.",
      502,
    );
  }
  const transaction = result?.data;
  if (
    response.ok &&
    result?.status === true &&
    transaction?.reference === reference &&
    transaction?.domain === mode
  ) {
    if (
      ["failed", "abandoned"].includes(transaction.status) &&
      !transaction.paid_at &&
      !transaction.paidAt
    )
      return transaction.status as "failed" | "abandoned";
    throw new HttpError(
      "Paystack has not confirmed this reference is closed and unpaid. Review it in Paystack.",
      409,
    );
  }
  if (
    !hasCheckout &&
    [400, 404].includes(response.status) &&
    result?.status === false &&
    (result.code === "transaction_not_found" ||
      ["transaction reference not found", "transaction not found"].includes(
        String(result.message).trim().toLowerCase(),
      ))
  )
    return "reference_not_found";
  throw new HttpError(
    "Paystack could not confirm this is an unpaid checkout. Review the reference in Paystack.",
    409,
  );
}
