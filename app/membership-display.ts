export const duesPlans = [
  ["monthly", "Monthly"],
  ["quarterly", "Quarterly"],
  ["annually", "Annual"],
] as const;

export function duesPlanLabel(plan: string) {
  return duesPlans.find(([key]) => key === plan)?.[1] ?? plan;
}

export function naira(amount: number) {
  return "₦" + amount.toLocaleString("en-NG");
}

export function memberPaymentStatus(
  status: string,
  outstanding: number,
  pending: number,
) {
  if (status === "active") return "Up to date";
  if (pending > 0) return "Payment pending";
  return outstanding > 0 ? "Dues outstanding" : "No outstanding balance";
}
