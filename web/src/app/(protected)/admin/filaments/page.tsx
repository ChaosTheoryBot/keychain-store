import {
  FilamentsAdmin,
  type FilamentRow,
} from "@/components/admin/filaments-admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AdminFilamentsPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("filament_inventory")
    .select(
      "id, brand, material, color_name, color_hex, stock_grams, estimated_cost_per_kg_cents, is_available",
    )
    .order("brand")
    .order("color_name");

  return <FilamentsAdmin initial={(data ?? []) as FilamentRow[]} />;
}
