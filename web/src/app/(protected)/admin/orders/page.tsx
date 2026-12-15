import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { isTestOrderRow } from "@/lib/admin/test-orders";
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
      "id, email, status, total_cents, currency, shipping_address, notes, created_at, public_token, is_test",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  const enriched = [];
  for (const o of orders ?? []) {
    const { data: items } = await supabase
      .from("order_items")
      .select("id, quantity, design_id, configuration_snapshot")
      .eq("order_id", o.id);

    const lines = [];
    for (const item of items ?? []) {
      let previewUrl: string | null = null;
      let nfcUrl: string | null = null;
      const { data: nfc } = await supabase
        .from("nfc_configs")
        .select("target_url, enabled")
        .eq("order_item_id", item.id)
        .maybeSingle();
      if (nfc?.enabled) nfcUrl = (nfc.target_url as string) ?? null;

      if (item.design_id) {
        const { data: asset } = await supabase
          .from("uploaded_assets")
          .select("storage_bucket, storage_path")
          .eq("design_id", item.design_id)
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

      const snap = (item.configuration_snapshot ?? {}) as {
        quoteRequest?: boolean;
        shape?: string;
        holePlacement?: string;
        cornerRoundness?: number;
      };
      const shapeName = snap.shape === "shape" ? "Shape" : "Contour";
      const loop = snap.holePlacement ?? "top";
      const round =
        snap.shape === "shape" && typeof snap.cornerRoundness === "number"
          ? ` · ${Math.round(snap.cornerRoundness * 100)}% round`
          : "";
      lines.push({
        itemId: item.id as string,
        quantity: Number(item.quantity ?? 0),
        nfcUrl,
        previewUrl,
        designId: (item.design_id as string) ?? null,
        isQuote: Boolean(snap.quoteRequest),
        shapeLabel: `${shapeName} · loop ${loop}${round}`,
      });
    }

    const first = lines[0];
    const isQuote =
      String(o.notes ?? "").includes("[QUOTE REQUEST]") ||
      lines.some((l) => l.isQuote);
    const isTest = isTestOrderRow({
      is_test: (o as { is_test?: boolean | null }).is_test,
      notes: (o.notes as string) ?? null,
    });
    const totalQty = lines.reduce((sum, l) => sum + l.quantity, 0);

    enriched.push({
      id: o.id as string,
      email: o.email as string,
      status: o.status as string,
      statusLabel: orderStatusLabel(o.status as OrderStatus),
      totalLabel: money(Number(o.total_cents ?? 0)),
      totalCents: Number(o.total_cents ?? 0),
      quantity: totalQty,
      nfcUrl: first?.nfcUrl ?? null,
      shippingAddress: (o.shipping_address ?? {}) as Record<string, unknown>,
      notes: (o.notes as string) ?? null,
      createdAt: o.created_at as string,
      isQuote,
      isTest,
      isNew: o.status === "paid" || isQuote,
      previewUrl: first?.previewUrl ?? null,
      designId: first?.designId ?? null,
      lines,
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
            Cart lines show as items under one order. One shipping label per
            order.
            {newCount > 0 ? (
              <span className="ml-2 inline-flex items-center rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-foreground">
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
