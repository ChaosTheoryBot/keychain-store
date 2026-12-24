import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionUser } from "@/lib/auth/guards";

export const ARCHIVED_DESIGN_STATUS = "archived";

export type DeleteDesignFailure = {
  ok: false;
  status: 400 | 401 | 404 | 500;
  code: string;
  error: string;
};

export type DeleteDesignSuccess = {
  ok: true;
  designId: string;
  /** True when the design row and artwork stay because an order still needs them. */
  keptForOrder: boolean;
};

export type DeleteDesignResult = DeleteDesignSuccess | DeleteDesignFailure;

export function isLibraryDesign(status: string | null | undefined): boolean {
  return status !== ARCHIVED_DESIGN_STATUS;
}

export function authorizeDesignDelete(
  user: SessionUser | null,
  designOwnerId: string | null | undefined,
): { ok: true } | DeleteDesignFailure {
  if (!user?.id) {
    return {
      ok: false,
      status: 401,
      code: "unauthorized",
      error: "Sign in required.",
    };
  }
  if (!designOwnerId) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      error: "Design not found.",
    };
  }
  if (user.role === "owner" || user.id === designOwnerId) {
    return { ok: true };
  }
  return {
    ok: false,
    status: 404,
    code: "not_found",
    error: "Design not found.",
  };
}

type AssetRow = {
  id: string;
  storage_bucket: string | null;
  storage_path: string | null;
};

function assetIdsFromDesign(design: {
  approved_asset_id?: string | null;
  configuration?: unknown;
}): string[] {
  const ids = new Set<string>();
  if (typeof design.approved_asset_id === "string" && design.approved_asset_id) {
    ids.add(design.approved_asset_id);
  }
  const cfg =
    design.configuration && typeof design.configuration === "object"
      ? (design.configuration as Record<string, unknown>)
      : {};
  for (const key of ["sourceAssetId", "latestAssetId"] as const) {
    const value = cfg[key];
    if (typeof value === "string" && value) ids.add(value);
  }
  const conversion = cfg.conversion;
  if (conversion && typeof conversion === "object") {
    const converted = (conversion as { convertedAssetId?: unknown })
      .convertedAssetId;
    if (typeof converted === "string" && converted) ids.add(converted);
  }
  return [...ids];
}

async function loadLinkedAssets(
  supabase: SupabaseClient,
  designId: string,
  extraIds: string[],
): Promise<AssetRow[]> {
  const { data: byDesign } = await supabase
    .from("uploaded_assets")
    .select("id, storage_bucket, storage_path")
    .eq("design_id", designId);
  const rows = [...((byDesign ?? []) as AssetRow[])];
  const seen = new Set(rows.map((row) => row.id));
  const missing = extraIds.filter((id) => !seen.has(id));
  if (missing.length > 0) {
    const { data: extras } = await supabase
      .from("uploaded_assets")
      .select("id, storage_bucket, storage_path")
      .in("id", missing);
    for (const row of (extras ?? []) as AssetRow[]) {
      if (!seen.has(row.id)) {
        rows.push(row);
        seen.add(row.id);
      }
    }
  }
  return rows;
}

async function designIsOnAnOrder(
  supabase: SupabaseClient,
  designId: string,
): Promise<{ ok: true; onOrder: boolean } | DeleteDesignFailure> {
  const { data, error } = await supabase
    .from("order_items")
    .select("id")
    .eq("design_id", designId)
    .limit(1);
  if (error) {
    return {
      ok: false,
      status: 500,
      code: "order_check_failed",
      error: "Could not check whether an order still needs this design.",
    };
  }
  return { ok: true, onOrder: (data ?? []).length > 0 };
}

async function removeUnusedStorage(
  supabase: SupabaseClient,
  assets: AssetRow[],
): Promise<void> {
  const byBucket = new Map<string, string[]>();
  for (const asset of assets) {
    const bucket = asset.storage_bucket;
    const path = asset.storage_path;
    if (!bucket || !path) continue;
    const list = byBucket.get(bucket) ?? [];
    list.push(path);
    byBucket.set(bucket, list);
  }
  for (const [bucket, paths] of byBucket) {
    await supabase.storage.from(bucket).remove(paths);
  }
}

/**
 * Delete a saved design from the customer library and admin lists.
 * Customers may delete only their own designs. The owner may delete any.
 * If an existing order still points at the design, the row and artwork stay
 * and the design is archived so fulfillment can still download it.
 */
export async function deleteSavedDesign(
  supabase: SupabaseClient,
  opts: {
    user: SessionUser | null;
    designId: string;
    confirm: boolean;
  },
): Promise<DeleteDesignResult> {
  if (!opts.confirm) {
    return {
      ok: false,
      status: 400,
      code: "confirm_required",
      error: "Confirm the delete before removing this design.",
    };
  }

  if (!opts.user?.id) {
    return {
      ok: false,
      status: 401,
      code: "unauthorized",
      error: "Sign in required.",
    };
  }

  const { data: design, error: loadError } = await supabase
    .from("designs")
    .select("id, user_id, status, approved_asset_id, configuration")
    .eq("id", opts.designId)
    .maybeSingle();

  if (loadError) {
    return {
      ok: false,
      status: 500,
      code: "load_failed",
      error: "Could not load this design.",
    };
  }

  const authz = authorizeDesignDelete(
    opts.user,
    (design?.user_id as string | null | undefined) ?? null,
  );
  if (!authz.ok) return authz;
  if (!design) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      error: "Design not found.",
    };
  }

  const orderCheck = await designIsOnAnOrder(supabase, opts.designId);
  if (!orderCheck.ok) return orderCheck;

  if (orderCheck.onOrder) {
    if (design.status === ARCHIVED_DESIGN_STATUS) {
      return { ok: true, designId: opts.designId, keptForOrder: true };
    }
    const { error: archiveError } = await supabase
      .from("designs")
      .update({ status: ARCHIVED_DESIGN_STATUS })
      .eq("id", opts.designId);
    if (archiveError) {
      return {
        ok: false,
        status: 500,
        code: "delete_failed",
        error: "Could not remove this design.",
      };
    }
    return { ok: true, designId: opts.designId, keptForOrder: true };
  }

  const assets = await loadLinkedAssets(
    supabase,
    opts.designId,
    assetIdsFromDesign({
      approved_asset_id: design.approved_asset_id as string | null,
      configuration: design.configuration,
    }),
  );

  const { error: deleteError } = await supabase
    .from("designs")
    .delete()
    .eq("id", opts.designId);
  if (deleteError) {
    return {
      ok: false,
      status: 500,
      code: "delete_failed",
      error: "Could not remove this design.",
    };
  }

  const assetIds = assets.map((asset) => asset.id);
  if (assetIds.length > 0) {
    await supabase.from("uploaded_assets").delete().in("id", assetIds);
  }
  await removeUnusedStorage(supabase, assets);

  return { ok: true, designId: opts.designId, keptForOrder: false };
}
