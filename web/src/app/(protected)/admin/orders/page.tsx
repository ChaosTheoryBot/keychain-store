import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { orderStatusLabel, type OrderStatus } from "@/lib/orders/status";
import { OrdersAdminClient } from "@/components/admin/orders-admin-client";
import { createSignedUrl } from "@/lib/storage/signed-url";
import { studioConfig } from "@/config/studio";

export const dynamic = "force-dynamic";

function money(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

export default async function AdminOrdersPage() {
  const supabase = await createClient();
  const { data: orders } = await supabase
    .from("orders")
    .select(
      "id, email, status, total_cents, currency, shipping_address, notes, created_at, public_token",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  const enriched = [];
  for (const o of orders ?? []) {
    const { data: items } = await supabase
      .from("order_items")
      .select("id, quantity, design_id, configuration_snapshot")
      .eq("order_id", o.id);
    const first = items?.[0];
    let previewUrl: string | null = null;
    let nfcUrl: string | null = null;
    if (first?.id) {
      const { data: nfc } = await supabase
        .from("nfc_configs")
        .select("target_url, enabled")
        .eq("order_item_id", first.id)
        .maybeSingle();
      if (nfc?.enabled) nfcUrl = (nfc.target_url as string) ?? null;
    }
    if (first?.design_id) {
      const { data: asset } = await supabase
        .from("uploaded_assets")
        .select("storage_bucket, storage_path")
        .eq("design_id", first.design_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (asset?.storage_path) {
        const signed = await createSignedUrl(
          supabase,
          (asset.storage_bucket as string) ||
            studioConfig.storage.outputsBucket,
          asset.storage_path as string,
        );
        if (!("error" in signed)) previewUrl = signed.signedUrl;
      }
    }
    const isQuote =
      String(o.notes ?? "").includes("[QUOTE REQUEST]") ||
      Boolean(
        (first?.configuration_snapshot as { quoteRequest?: boolean } | null)
          ?.quoteRequest,
      );
    enriched.push({
      id: o.id as string,
      email: o.email as string,
      status: o.status as string,
      statusLabel: orderStatusLabel(o.status as OrderStatus),
      totalLabel: money(Number(o.total_cents ?? 0)),
      totalCents: Number(o.total_cents ?? 0),
      quantity: Number(first?.quantity ?? 0),
      nfcUrl,
      shippingAddress: (o.shipping_address ?? {}) as Record<string, unknown>,
      notes: (o.notes as string) ?? null,
      createdAt: o.created_at as string,
      isQuote,
      isNew: o.status === "paid" || isQuote,
      previewUrl,
      designId: (first?.design_id as string) ?? null,
    });
  }

  const newCount = enriched.filter((o) => o.isNew).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-semibold text-charcoal">
            Orders
          </h2>
          <p className="mt-1 text-sm text-muted">
            2D pivot: download the design image and convert in MakerWorld.
            {newCount > 0 ? (
              <span className="ml-2 inline-flex items-center rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-white">
                {newCount} new
              </span>
            ) : null}
          </p>
        </div>
        <Link
          href="/admin/orders/labels"
          className="rounded-full border border-border bg-background-elevated px-3 py-2 text-sm font-semibold text-charcoal"
        >
          Print shipping labels
        </Link>
      </div>
      <OrdersAdminClient orders={enriched} />
    </div>
  );
}
