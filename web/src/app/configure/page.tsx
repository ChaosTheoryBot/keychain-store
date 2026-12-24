import { ConfigureClient } from "@/components/configure/configure-client";
import { FILAMENT_INVENTORY } from "@/config/filament-inventory";
import { studioConfig } from "@/config/studio";
import { getStripeEnv } from "@/lib/stripe/config";
import { getPublicSupabaseEnv } from "@/lib/env";
import { isOwnerTestCheckout } from "@/lib/pricing/owner-test-order";
import { createSignedUrl } from "@/lib/storage/signed-url";
import { customerPreviewAssetId } from "@/lib/studio/customer-preview";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { nfcFromDesignConfiguration } from "@/lib/studio/nfc";
import { loadAvailableFilaments } from "@/lib/studio/load-filaments";
import {
  normalizeLoopSide,
  parseLoopSide,
} from "@/lib/preview/plate-geometry";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  design?: string;
  reorder?: string;
  item?: string;
  canceled?: string;
  shape?: string;
  roundness?: string;
  loop?: string;
}>;

export default async function ConfigurePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const { configured } = getPublicSupabaseEnv();
  const user = configured ? await getSessionUser() : null;
  const stripe = getStripeEnv();

  let filaments: {
    id: string;
    color_name: string;
    color_hex: string;
  }[] = [];
  let reorderSnapshot: Record<string, unknown> | null = null;
  let designPreviewUrl: string | null = null;

  // Studio → Configure handoff can pass Contour/Shape prefs in the query string.
  const queryShapePrefs: Record<string, unknown> = {};
  if (sp.shape === "contour" || sp.shape === "shape") {
    queryShapePrefs.shape = sp.shape;
  }
  const roundness = sp.roundness != null ? Number(sp.roundness) : NaN;
  if (Number.isFinite(roundness)) {
    queryShapePrefs.cornerRoundness = Math.min(1, Math.max(0, roundness));
  }
  if (parseLoopSide(sp.loop)) {
    queryShapePrefs.holePlacement = normalizeLoopSide(sp.loop);
  }

  if (configured) {
    try {
      const supabase = await createClient();
      const loaded = await loadAvailableFilaments(supabase);
      filaments = loaded.map((f) => ({
        id: f.id,
        color_name: f.colorName,
        color_hex: f.colorHex,
      }));

      if (sp.design && user && !sp.reorder) {
        const { data: design } = await supabase
          .from("designs")
          .select("id, user_id, configuration, status")
          .eq("id", sp.design)
          .maybeSingle();
        if (design?.user_id === user.id && design.status !== "archived") {
          const nfc = nfcFromDesignConfiguration(design.configuration);
          queryShapePrefs.nfc = {
            enabled: nfc.enabled,
            targetUrl: nfc.targetUrl,
          };
        }
      }

      if (sp.reorder && user) {
        const { data: order } = await supabase
          .from("orders")
          .select("id, user_id")
          .eq("id", sp.reorder)
          .maybeSingle();
        if (order?.user_id === user.id) {
          let q = supabase
            .from("order_items")
            .select("configuration_snapshot")
            .eq("order_id", order.id);
          if (sp.item) q = q.eq("id", sp.item);
          const { data: items } = await q.limit(1);
          const snap = items?.[0]?.configuration_snapshot;
          if (snap && typeof snap === "object") {
            reorderSnapshot = snap as Record<string, unknown>;
          }
        }
      }

    } catch {
      filaments = [];
    }

    if (sp.design && user) {
      try {
        const supabase = await createClient();
        const { data: design } = await supabase
          .from("designs")
          .select("id, user_id, approved_asset_id, configuration, status")
          .eq("id", sp.design)
          .maybeSingle();
        if (design?.user_id === user.id && design.status !== "archived") {
          const assetId = customerPreviewAssetId({
            approvedAssetId: design.approved_asset_id as string | null,
            configuration: design.configuration,
          });
          if (assetId) {
            const { data: asset } = await supabase
              .from("uploaded_assets")
              .select("storage_bucket, storage_path, user_id")
              .eq("id", assetId)
              .maybeSingle();
            if (asset?.storage_path && asset.user_id === user.id) {
              const signed = await createSignedUrl(
                supabase,
                (asset.storage_bucket as string) ||
                  studioConfig.storage.outputsBucket,
                asset.storage_path as string,
                studioConfig.storage.signedUrlSeconds,
              );
              if ("signedUrl" in signed) designPreviewUrl = signed.signedUrl;
            }
          }
        }
      } catch {
        designPreviewUrl = null;
      }
    }
  }

  if (filaments.length === 0) {
    filaments = FILAMENT_INVENTORY.map((f) => ({
      id: f.id,
      color_name: f.name,
      color_hex: f.hex,
    }));
  }

  return (
    <>
      {sp.canceled ? (
        <div className="border-b border-border bg-warm-wash px-4 py-3 text-center text-sm text-charcoal">
          Checkout canceled — return to{" "}
          <a href="/cart" className="font-semibold text-accent">
            your cart
          </a>
          . No charge was made.
        </div>
      ) : null}
      <ConfigureClient
        signedIn={Boolean(user)}
        userEmail={user?.email ?? null}
        ownerTest={isOwnerTestCheckout(user?.role)}
        designId={sp.design ?? null}
        designPreviewUrl={designPreviewUrl}
        filaments={filaments}
        stripeConfigured={stripe.configured}
        initialReorder={
          reorderSnapshot
            ? { ...queryShapePrefs, ...reorderSnapshot }
            : Object.keys(queryShapePrefs).length
              ? queryShapePrefs
              : null
        }
      />
    </>
  );
}
