import { createClient } from "@/lib/supabase/server";
import { ShippingLabelsPrint } from "@/components/admin/shipping-labels-print";

export const dynamic = "force-dynamic";

const FROM_ADDRESS = {
  name: process.env.OWNER_SHIP_FROM_NAME?.trim() || "Custom Keyworks",
  line1: process.env.OWNER_SHIP_FROM_LINE1?.trim() || "Add OWNER_SHIP_FROM_* secrets",
  line2: process.env.OWNER_SHIP_FROM_LINE2?.trim() || "",
  city: process.env.OWNER_SHIP_FROM_CITY?.trim() || "",
  state: process.env.OWNER_SHIP_FROM_STATE?.trim() || "",
  postal: process.env.OWNER_SHIP_FROM_POSTAL?.trim() || "",
  country: process.env.OWNER_SHIP_FROM_COUNTRY?.trim() || "US",
};

export default async function ShippingLabelsPage() {
  const supabase = await createClient();
  const { data: orders } = await supabase
    .from("orders")
    .select("id, email, shipping_address, status, created_at, notes")
    .in("status", ["paid", "in_production", "shipped"])
    .order("created_at", { ascending: false })
    .limit(50);

  const labels = (orders ?? []).map((o) => {
    const notes = String(o.notes ?? "");
    const isTest = notes.includes("[TEST ORDER]");
    return {
      orderId: o.id as string,
      email: isTest ? `TEST · ${o.email}` : (o.email as string),
      to: (o.shipping_address ?? {}) as Record<string, string>,
      from: FROM_ADDRESS,
      status: o.status as string,
    };
  });

  return <ShippingLabelsPrint labels={labels} />;
}
