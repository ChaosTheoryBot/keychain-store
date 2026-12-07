import { PricingAdmin } from "@/components/admin/pricing-admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const DEFAULT_PRODUCT_ID = "11111111-1111-1111-1111-111111111111";

export default async function AdminPricingPage() {
  const supabase = await createClient();
  const [tiers, discounts] = await Promise.all([
    supabase.from("pricing_tiers").select("*").order("sort_order"),
    supabase
      .from("pricing_discounts")
      .select("*")
      .order("created_at", { ascending: false }),
  ]);

  return (
    <PricingAdmin
      tiers={(tiers.data ?? []) as Parameters<typeof PricingAdmin>[0]["tiers"]}
      discounts={
        (discounts.data ?? []) as Parameters<typeof PricingAdmin>[0]["discounts"]
      }
      defaultProductId={DEFAULT_PRODUCT_ID}
    />
  );
}
