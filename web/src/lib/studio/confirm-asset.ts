/**
 * Resolve the artwork asset id used when confirming a studio design.
 * Never invent a nil UUID — that fails asset lookup on configured Supabase.
 */
export function resolveConfirmAssetId(opts: {
  resultAssetId?: string | null;
  latestAssetId?: string | null;
  approvedAssetId?: string | null;
}): string | null {
  const nil = "00000000-0000-0000-0000-000000000000";
  for (const raw of [
    opts.resultAssetId,
    opts.latestAssetId,
    opts.approvedAssetId,
  ]) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (!id || id === nil) continue;
    return id;
  }
  return null;
}
