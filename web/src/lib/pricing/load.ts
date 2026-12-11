import type { SupabaseClient } from "@supabase/supabase-js";
import type { PricingDiscountRow, PricingTierRow } from "./types";

/** Load active pricing tiers for a product from the DB (authoritative source). */
export async function loadPricingTiers(
  supabase: SupabaseClient,
  productId: string,
): Promise<PricingTierRow[]> {
  const { data, error } = await supabase
    .from("pricing_tiers")
    .select(
      "id, product_id, name, min_qty, max_qty, unit_price_cents, nfc_surcharge_cents, complexity_surcharge_cents, sort_order, is_active",
    )
    .eq("product_id", productId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });

  if (error) throw new Error(`Failed to load pricing tiers: ${error.message}`);
  return (data ?? []) as PricingTierRow[];
}

/** Load active discounts (optional code matching happens in the engine). */
export async function loadPricingDiscounts(
  supabase: SupabaseClient,
  productId: string,
): Promise<PricingDiscountRow[]> {
  const { data, error } = await supabase
    .from("pricing_discounts")
    .select(
      "id, product_id, code, name, percent_off, amount_off_cents, is_active, starts_at, ends_at",
    )
    .eq("is_active", true)
    .or(`product_id.eq.${productId},product_id.is.null`);

  if (error) {
    // Table may not exist until Phase 4 migration is applied.
    if (error.message.includes("pricing_discounts") || error.code === "42P01") {
      return [];
    }
    throw new Error(`Failed to load discounts: ${error.message}`);
  }
  return (data ?? []) as PricingDiscountRow[];
}
