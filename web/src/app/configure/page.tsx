import { ConfigureClient } from "@/components/configure/configure-client";
import { getStripeEnv } from "@/lib/stripe/config";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  design?: string;
  reorder?: string;
  item?: string;
  canceled?: string;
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

  if (configured) {
    try {
      const supabase = await createClient();
      const { data } = await supabase
        .from("filament_inventory")
        .select("id, color_name, color_hex")
        .eq("is_available", true)
        .order("color_name");
      filaments = data ?? [];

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
  }

  if (filaments.length === 0) {
    filaments = [
      {
        id: "00000000-0000-0000-0000-000000000001",
        color_name: "Matte White",
        color_hex: "#F5F5F0",
      },
      {
        id: "00000000-0000-0000-0000-000000000002",
        color_name: "Matte Black",
        color_hex: "#1A1A1A",
      },
      {
        id: "00000000-0000-0000-0000-000000000003",
        color_name: "Matte Teal",
        color_hex: "#0F766E",
      },
    ];
  }

  return (
    <>
      {sp.canceled ? (
        <div className="border-b border-border bg-warm-wash px-4 py-3 text-center text-sm text-charcoal">
          Checkout canceled — your configuration is still here. No charge was made.
        </div>
      ) : null}
      <ConfigureClient
        signedIn={Boolean(user)}
        userEmail={user?.email ?? null}
        designId={sp.design ?? null}
        filaments={filaments}
        stripeConfigured={stripe.configured}
        initialReorder={reorderSnapshot}
      />
    </>
  );
}
