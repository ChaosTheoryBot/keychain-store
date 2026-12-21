/**
 * Identical-design grouping for bulk pricing.
 * Any change to names, lettering, colors, logos, dimensions, or geometry
 * is a separate design. NFC is a surcharge, not a design change.
 * Legacy "corner" loops map to the same physical top-right corner.
 */

import { normalizeLoopSide } from "@/lib/preview/plate-geometry";

export type DesignIdentity = {
  designId?: string | null;
  shape?: string | null;
  holePlacement?: string | null;
  cornerRoundness?: number | null;
  /** Used only when designId is missing so unrelated lines stay separate. */
  lineKey?: string | null;
};

export function identicalDesignKey(input: DesignIdentity): string {
  const designId = input.designId?.trim() || input.lineKey?.trim() || "";
  const shape = input.shape === "shape" ? "shape" : "contour";
  const hole = normalizeLoopSide(input.holePlacement);
  const roundness =
    typeof input.cornerRoundness === "number" && Number.isFinite(input.cornerRoundness)
      ? input.cornerRoundness.toFixed(2)
      : "0.35";
  return `${designId}|${shape}|${hole}|${roundness}`;
}

export function groupedQuantities<T extends DesignIdentity & { quantity: number }>(
  lines: T[],
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const line of lines) {
    const key = identicalDesignKey(line);
    totals.set(key, (totals.get(key) ?? 0) + line.quantity);
  }
  return totals;
}
