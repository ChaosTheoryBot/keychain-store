/**
 * Customer-facing previews must stay the generated design the shopper confirmed.
 * Confirm still bakes a MakerWorld plate for manufacturing, but that plate must
 * not replace the studio image on Quantity & NFC or in design lists.
 */

export function customerPreviewAssetId(opts: {
  approvedAssetId?: string | null;
  configuration?: unknown;
}): string | null {
  const cfg = (opts.configuration ?? {}) as {
    sourceAssetId?: unknown;
    latestAssetId?: unknown;
  };
  if (typeof cfg.sourceAssetId === "string" && cfg.sourceAssetId) {
    return cfg.sourceAssetId;
  }
  if (typeof cfg.latestAssetId === "string" && cfg.latestAssetId) {
    return cfg.latestAssetId;
  }
  if (typeof opts.approvedAssetId === "string" && opts.approvedAssetId) {
    return opts.approvedAssetId;
  }
  return null;
}
