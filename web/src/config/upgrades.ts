/**
 * Optional upgrades: individual name personalization + Embedded NFC.
 * Surcharge amounts here are owner-locked defaults; the pricing engine and
 * checkout recompute on the server and never trust client money fields.
 */

export const MIN_ORDER_SUBTOTAL_CENTS = 2499; // $24.99

/** Embedded NFC — flat per-keychain surcharge (owner: $3.99). */
export const NFC_UPGRADE_SURCHARGE_CENTS = 399;
export const NFC_UPGRADE_LABEL = "Embedded NFC — Tap to Connect";

export const NFC_CONTENT_TYPES = [
  { id: "website", label: "Website URL", needsUrl: true },
  { id: "digital_business_card", label: "Digital business card", needsUrl: true },
  { id: "social_profile", label: "Social media profile", needsUrl: true },
  { id: "custom_url", label: "Custom URL", needsUrl: true },
  { id: "blank", label: "Blank programmable tag", needsUrl: false },
] as const;

export type NfcContentTypeId = (typeof NFC_CONTENT_TYPES)[number]["id"];

/**
 * Per-unit name personalization surcharge by order quantity.
 * Qty 1 uses the 2–9 band ($2.00) when names are enabled.
 */
export const NAME_SURCHARGE_TIERS = [
  { minQty: 100, maxQty: null as number | null, perUnitCents: 75, label: "100+" },
  { minQty: 50, maxQty: 99, perUnitCents: 100, label: "50–99" },
  { minQty: 25, maxQty: 49, perUnitCents: 125, label: "25–49" },
  { minQty: 10, maxQty: 24, perUnitCents: 150, label: "10–24" },
  { minQty: 1, maxQty: 9, perUnitCents: 200, label: "1–9" },
] as const;

export const NAME_MAX_LENGTH = 24;
export const NAMEPLATE_DEFAULT_FONT = "Outfit";

export function nameSurchargePerUnitCents(quantity: number): number {
  if (!Number.isInteger(quantity) || quantity < 1) return 0;
  for (const tier of NAME_SURCHARGE_TIERS) {
    if (
      quantity >= tier.minQty &&
      (tier.maxQty === null || quantity <= tier.maxQty)
    ) {
      return tier.perUnitCents;
    }
  }
  return 0;
}

export function expandNamesForQuantity(
  quantity: number,
  mode: "same" | "unique",
  sharedName: string,
  uniqueNames: string[],
): string[] {
  if (mode === "same") {
    const n = sharedName.trim();
    return Array.from({ length: quantity }, () => n);
  }
  const out = uniqueNames.slice(0, quantity).map((n) => n.trim());
  while (out.length < quantity) out.push("");
  return out;
}

export function parseNameListText(raw: string): string[] {
  return raw
    .split(/\r?\n|,/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function parseNameCsv(text: string): string[] {
  // Simple CSV: first column of each row; skip optional header "name"
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const names: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const first = line.split(",")[0]?.replace(/^"|"$/g, "").trim() ?? "";
    if (i === 0 && /^name$/i.test(first)) continue;
    if (first) names.push(first);
  }
  return names;
}
