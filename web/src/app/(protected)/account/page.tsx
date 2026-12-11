import { redirect } from "next/navigation";
import { signOut } from "@/lib/auth/actions";
import { guardAccount } from "@/lib/auth/guards";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import {
  AccountClient,
  type AccountOrder,
} from "@/components/account/account-client";
import type { OrderStatus } from "@/lib/orders/status";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    redirect("/login");
  }

  const session = await getSessionUser();
  const guard = guardAccount(session);
  if (!guard.ok) {
    redirect(guard.redirectTo);
  }

  const supabase = await createClient();
  const { data: ordersRaw } = await supabase
    .from("orders")
    .select("id, status, total_cents, created_at, public_token, order_items(id, quantity)")
    .eq("user_id", guard.user.id)
    .order("created_at", { ascending: false });

  const orders: AccountOrder[] = (ordersRaw ?? []).map((o) => ({
    id: o.id as string,
    status: o.status as OrderStatus,
    total_cents: o.total_cents as number,
    created_at: o.created_at as string,
    public_token: (o.public_token as string) ?? "",
    items: ((o.order_items as { id: string; quantity: number }[] | null) ?? []).map(
      (i) => ({ id: i.id, quantity: i.quantity }),
    ),
  }));

  return (
    <>
      <AccountClient
        email={guard.user.email}
        role={guard.user.role ?? "customer"}
        orders={orders}
      />
      <div className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        <form action={signOut}>
          <button
            type="submit"
            className="rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-charcoal transition hover:border-soft-gray"
          >
            Sign out
          </button>
        </form>
      </div>
    </>
  );
}
