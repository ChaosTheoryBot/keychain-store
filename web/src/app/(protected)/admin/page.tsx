import { redirect } from "next/navigation";
import { AdminDashboard } from "@/components/admin/admin-dashboard";
import { loadAdminDashboard } from "@/lib/admin/queries";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) redirect("/login");

  const supabase = await createClient();
  const data = await loadAdminDashboard(supabase);

  return <AdminDashboard data={data} />;
}
