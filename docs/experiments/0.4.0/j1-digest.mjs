import { createHash } from "node:crypto";

// J1 samples use ASCII keys, safe integers and decimal strings for ns.
// Arrays (including entries and attempts) retain the evidence order.
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]));
}

export function digest(value) {
  return createHash("sha256").update(JSON.stringify(ordered(value)), "utf8").digest("hex");
}
