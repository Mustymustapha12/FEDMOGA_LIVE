export function normalizeRegistrationEmail(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function normalizeRegistrationPhone(value: unknown) {
  if (typeof value !== "string" || value.length > 30) return "";
  const compact = value.trim().replace(/[\s().-]/g, "");
  const localMobile = /^0([789]\d{9})$/.exec(compact);
  const internationalMobile = /^(?:\+234|00234|234)0?([789]\d{9})$/.exec(
    compact,
  );
  const match = localMobile || internationalMobile;
  if (match) return "+234" + match[1];
  if (/^00[1-9]\d{6,14}$/.test(compact)) return "+" + compact.slice(2);
  return /^\+?\d{7,15}$/.test(compact) ? compact : "";
}

export function normalizeRegistrationName(value: unknown) {
  return typeof value === "string"
    ? value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()
    : "";
}
