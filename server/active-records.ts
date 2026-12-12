const recordTables = {
  registration: "registrations",
  member: "members",
  payment: "payments",
  dues: "dues_payments",
  transfer: "bank_transfer_submissions",
  admin: "admins",
} as const;

export type RecycleKind = keyof typeof recordTables;

export function activeRecord(kind: RecycleKind, id: string) {
  return `NOT EXISTS (SELECT 1 FROM recycle_records recycled
    WHERE recycled.kind='${kind}' AND recycled.source_id=${id} AND recycled.active=1)`;
}

export function activeTable(kind: RecycleKind) {
  return `(SELECT original.* FROM ${recordTables[kind]} original
    WHERE ${activeRecord(kind, "original.id")})`;
}
