/**
 * The store prints with one nozzle. Customers, quotes, checkout, admin
 * batches, and generation all lock to this size.
 */

export const STORE_NOZZLE_MM = 0.2 as const;

export const STORE_NOZZLE_UNSUPPORTED_CODE = "nozzle_unsupported";

export const STORE_NOZZLE_UNSUPPORTED_MESSAGE =
  "This store prints with a 0.2 mm nozzle only.";

const NOZZLE_KEYS = new Set(["nozzleMm", "nozzle_mm", "nozzle"]);

export function isStoreNozzleMm(value: unknown): boolean {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && Math.abs(n - STORE_NOZZLE_MM) < 1e-6;
}

function asFiniteNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * First nozzle size found on a request body, nested configuration, or cart
 * line. Missing nozzle is fine — the server locks the job to 0.2 mm.
 */
export function findRequestedNozzleMm(
  value: unknown,
  depth = 0,
): number | null {
  if (value == null || depth > 8) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findRequestedNozzleMm(item, depth + 1);
      if (found != null) return found;
    }
    return null;
  }
  if (typeof value !== "object") return null;
  const rec = value as Record<string, unknown>;
  for (const key of NOZZLE_KEYS) {
    if (!(key in rec)) continue;
    const n = asFiniteNumber(rec[key]);
    if (n != null) return n;
  }
  for (const nested of Object.values(rec)) {
    if (nested && typeof nested === "object") {
      const found = findRequestedNozzleMm(nested, depth + 1);
      if (found != null) return found;
    }
  }
  return null;
}

export type StoreNozzleCheck =
  | { ok: true; nozzleMm: typeof STORE_NOZZLE_MM }
  | {
      ok: false;
      error: string;
      code: typeof STORE_NOZZLE_UNSUPPORTED_CODE;
    };

/** Reject any explicit nozzle other than 0.2 mm. Omitted nozzle is allowed. */
export function assertStoreNozzle(value: unknown): StoreNozzleCheck {
  const requested = findRequestedNozzleMm(value);
  if (requested == null || isStoreNozzleMm(requested)) {
    return { ok: true, nozzleMm: STORE_NOZZLE_MM };
  }
  return {
    ok: false,
    error: STORE_NOZZLE_UNSUPPORTED_MESSAGE,
    code: STORE_NOZZLE_UNSUPPORTED_CODE,
  };
}

export function compatibleStoreNozzlesMm(
  requested?: readonly number[] | null,
): { ok: true; nozzles: [typeof STORE_NOZZLE_MM] } | StoreNozzleCheck {
  if (!requested || requested.length === 0) {
    return { ok: true, nozzles: [STORE_NOZZLE_MM] };
  }
  if (requested.every((n) => isStoreNozzleMm(n))) {
    return { ok: true, nozzles: [STORE_NOZZLE_MM] };
  }
  return {
    ok: false,
    error: STORE_NOZZLE_UNSUPPORTED_MESSAGE,
    code: STORE_NOZZLE_UNSUPPORTED_CODE,
  };
}
