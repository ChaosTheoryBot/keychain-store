"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import {
  FAKE_SHIPPING_ADDRESSES,
  TEST_ORDER_PRESETS,
  type TestOrderPreset,
} from "@/lib/admin/test-orders";

export type AdminOrderLine = {
  itemId: string;
  quantity: number;
  nfcUrl: string | null;
  previewUrl: string | null;
  designId: string | null;
  isQuote?: boolean;
  shapeLabel?: string | null;
};

export type AdminOrderRow = {
  id: string;
  email: string;
  status: string;
  statusLabel: string;
  totalLabel: string;
  totalCents: number;
  quantity: number;
  nfcUrl: string | null;
  shippingAddress: Record<string, unknown>;
  notes: string | null;
  createdAt: string;
  isQuote: boolean;
  isNew: boolean;
  isTest: boolean;
  previewUrl: string | null;
  designId: string | null;
  lines?: AdminOrderLine[];
};

const STATUS_OPTIONS = [
  "paid",
  "in_production",
  "shipped",
  "completed",
  "cancelled",
] as const;

const PRESET_LABELS: Record<TestOrderPreset, string> = {
  single_item: "Single item (qty 1)",
  multi_item: "Multi-item cart (3 lines)",
  nfc_with_url: "NFC with URL",
  tier_5_9: "Tier 5–9 (qty 5)",
  tier_10_24: "Tier 10–24 (qty 12)",
  tier_25_49: "Tier 25–49 (qty 25 + NFC)",
  quote_style: "Quote-style (100+)",
};

type FilterMode = "all" | "test" | "live";

/** Only https:// NFC destinations render as links (blocks javascript: etc.). */
export function SafeNfcUrl({ url }: { url: string }) {
  const trimmed = url.trim();
  const safe = /^https:\/\//i.test(trimmed);
  if (safe) {
    return (
      <a
        href={trimmed}
        className="break-all text-accent underline"
        target="_blank"
        rel="noopener noreferrer"
      >
        {trimmed}
      </a>
    );
  }
  return <span className="break-all text-muted">{trimmed}</span>;
}

function addrLine(a: Record<string, unknown>) {
  const name = String(a.name ?? "");
  const line1 = String(a.line1 ?? a.address1 ?? "");
  const city = String(a.city ?? "");
  const state = String(a.state ?? "");
  const postal = String(a.postal ?? a.postal_code ?? "");
  return [name, line1, [city, state, postal].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(" · ");
}

export function OrdersAdminClient({ orders }: { orders: AdminOrderRow[] }) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [preset, setPreset] = useState<TestOrderPreset>("single_item");
  const [addressIndex, setAddressIndex] = useState(0);
  const [formOpen, setFormOpen] = useState(false);

  const visible = useMemo(() => {
    if (filter === "test") return orders.filter((o) => o.isTest);
    if (filter === "live") return orders.filter((o) => !o.isTest);
    return orders;
  }, [orders, filter]);

  const testCount = orders.filter((o) => o.isTest).length;

  function rejectOrder(order: AdminOrderRow) {
    const paid = ["paid", "in_production", "shipped"].includes(order.status);
    const ok = window.confirm(
      paid
        ? `Reject order ${order.id.slice(0, 8)} and refund ${order.totalLabel} in full? This refund is real money and cannot be undone.`
        : `Reject unpaid order ${order.id.slice(0, 8)}? No charge or refund will be made.`,
    );
    if (!ok) return;
    setMessage(null);
    startTransition(() => {
      void (async () => {
        const postReject = (confirmRefund: boolean) =>
          fetch(`/api/admin/orders/${order.id}/reject`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirmRefund }),
          });
        let res = await postReject(paid);
        let data = await res.json().catch(() => ({}));
        if (!res.ok && data.code === "confirm_refund_required") {
          const refundOk = window.confirm(
            `Order ${order.id.slice(0, 8)} was paid. Rejecting will refund ${order.totalLabel} in full. Continue?`,
          );
          if (!refundOk) return;
          res = await postReject(true);
          data = await res.json().catch(() => ({}));
        }
        if (!res.ok) {
          setMessage(
            data.error ?? `Could not reject order (${res.status})`,
          );
          return;
        }
        window.location.reload();
      })();
    });
  }

  function setStatus(orderId: string, status: string) {
    setMessage(null);
    startTransition(() => {
      void (async () => {
        const res = await fetch(`/api/admin/orders/${orderId}/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMessage(data.error ?? "Status update failed");
          return;
        }
        window.location.reload();
      })();
    });
  }

  function createTestOrder() {
    setMessage(null);
    startTransition(() => {
      void (async () => {
        const res = await fetch("/api/admin/orders/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ preset, addressIndex }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMessage(data.error ?? "Could not create test order");
          return;
        }
        window.location.reload();
      })();
    });
  }

  function deleteTestOrder(orderId: string) {
    if (!window.confirm("Delete this TEST order? This cannot be undone.")) {
      return;
    }
    setMessage(null);
    startTransition(() => {
      void (async () => {
        const res = await fetch("/api/admin/orders/test", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMessage(data.error ?? "Could not delete test order");
          return;
        }
        window.location.reload();
      })();
    });
  }

  function deleteAllTestOrders() {
    if (
      !window.confirm(
        `Delete all ${testCount} TEST order(s)? Real customer orders are not affected.`,
      )
    ) {
      return;
    }
    setMessage(null);
    startTransition(() => {
      void (async () => {
        const res = await fetch("/api/admin/orders/test", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deleteAll: true }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMessage(data.error ?? "Could not delete test orders");
          return;
        }
        window.location.reload();
      })();
    });
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-background-elevated p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["all", "All"],
                ["live", "Live only"],
                ["test", "TEST only"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                disabled={pending}
                onClick={() => setFilter(value)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                  filter === value
                    ? "bg-foreground text-background"
                    : "border border-border bg-background text-foreground"
                }`}
              >
                {label}
                {value === "test" && testCount > 0 ? ` (${testCount})` : ""}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => setFormOpen((v) => !v)}
              className="rounded-full bg-accent px-3 py-2 text-sm font-semibold text-accent-foreground"
            >
              {formOpen ? "Hide test form" : "Create test order"}
            </button>
            {testCount > 0 ? (
              <button
                type="button"
                disabled={pending}
                onClick={deleteAllTestOrders}
                className="rounded-full border border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800"
              >
                Delete all TEST
              </button>
            ) : null}
          </div>
        </div>

        {formOpen ? (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            <p className="text-sm text-muted">
              Creates a real order row marked TEST — no Stripe charge, no
              emails. Use it to try the list, status changes, detail, labels,
              NFC, multi-line carts, and quotes.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="font-medium text-charcoal">Preset</span>
                <select
                  value={preset}
                  disabled={pending}
                  onChange={(e) =>
                    setPreset(e.target.value as TestOrderPreset)
                  }
                  className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  {TEST_ORDER_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {PRESET_LABELS[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="font-medium text-charcoal">
                  Fake shipping address
                </span>
                <select
                  value={addressIndex}
                  disabled={pending}
                  onChange={(e) => setAddressIndex(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  {FAKE_SHIPPING_ADDRESSES.map((a, i) => (
                    <option key={a.name} value={i}>
                      {a.name} · {a.city}, {a.state}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              type="button"
              disabled={pending}
              onClick={createTestOrder}
              className="w-full rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground sm:w-auto"
            >
              {pending ? "Working…" : "Create test order"}
            </button>
          </div>
        ) : null}
      </div>

      {message ? (
        <p className="text-sm text-red-700" role="alert">
          {message}
        </p>
      ) : null}

      {visible.length === 0 ? (
        <p className="rounded-lg border border-border bg-background-elevated p-6 text-sm text-muted">
          {orders.length === 0
            ? "No orders yet."
            : filter === "test"
              ? "No TEST orders. Create one with the button above."
              : "No orders match this filter."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-background-elevated">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-border text-muted">
              <tr>
                <th className="px-3 py-3 font-medium">Design</th>
                <th className="px-3 py-3 font-medium">Order</th>
                <th className="px-3 py-3 font-medium">Qty / NFC</th>
                <th className="px-3 py-3 font-medium">Ship to</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 font-medium">Total</th>
                <th className="px-3 py-3 font-medium">Reject</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((o) => (
                <tr
                  key={o.id}
                  className={`border-b border-border/70 last:border-0 ${
                    o.isNew ? "bg-accent/5" : ""
                  }`}
                >
                  <td className="px-3 py-3 align-top">
                    <div className="flex flex-wrap gap-2">
                      {(o.lines?.length
                        ? o.lines
                        : [
                            {
                              itemId: o.id,
                              quantity: o.quantity,
                              nfcUrl: o.nfcUrl,
                              previewUrl: o.previewUrl,
                              designId: o.designId,
                            },
                          ]
                      ).map((line) => (
                        <div key={line.itemId} className="w-14">
                          {line.previewUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={line.previewUrl}
                              alt=""
                              className="h-14 w-14 rounded-lg border border-border object-contain bg-warm-wash"
                            />
                          ) : (
                            <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-warm-wash text-[10px] text-muted">
                              No img
                            </div>
                          )}
                          {line.previewUrl ? (
                            <a
                              href={line.previewUrl}
                              className="mt-1 block text-[10px] font-semibold text-accent"
                              target="_blank"
                              rel="noreferrer"
                            >
                              DL
                            </a>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-3 align-top">
                    <Link
                      href={`/admin/orders/${o.id}`}
                      className="font-medium text-accent hover:underline"
                    >
                      {o.id.slice(0, 8)}
                    </Link>
                    {o.isTest ? (
                      <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-900">
                        TEST
                      </span>
                    ) : null}
                    {o.isQuote ? (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                        Quote
                      </span>
                    ) : null}
                    {o.isNew && !o.isQuote ? (
                      <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold text-accent-foreground">
                        New
                      </span>
                    ) : null}
                    {(o.lines?.length ?? 0) > 1 ? (
                      <span className="ml-2 rounded-full bg-warm-wash px-2 py-0.5 text-[10px] font-semibold text-charcoal">
                        {o.lines!.length} lines
                      </span>
                    ) : null}
                    <p className="mt-1 text-xs text-muted">{o.email}</p>
                    <p className="text-[11px] text-soft-gray">
                      {new Date(o.createdAt).toLocaleString()}
                    </p>
                    {o.isTest ? (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => deleteTestOrder(o.id)}
                        className="mt-2 text-[11px] font-semibold text-red-700 underline"
                      >
                        Delete TEST
                      </button>
                    ) : null}
                  </td>
                  <td className="px-3 py-3 align-top">
                    <ul className="space-y-2">
                      {(o.lines?.length
                        ? o.lines
                        : [
                            {
                              itemId: o.id,
                              quantity: o.quantity,
                              nfcUrl: o.nfcUrl,
                              previewUrl: o.previewUrl,
                              designId: o.designId,
                            },
                          ]
                      ).map((line, idx) => (
                        <li key={line.itemId} className="text-xs">
                          <p className="font-medium text-charcoal">
                            Line {idx + 1}: ×{line.quantity}
                          </p>
                          {line.shapeLabel ? (
                            <p className="text-soft-gray">{line.shapeLabel}</p>
                          ) : null}
                          {line.nfcUrl ? (
                            <SafeNfcUrl url={line.nfcUrl} />
                          ) : (
                            <p className="text-muted">No NFC</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td className="max-w-[14rem] px-3 py-3 align-top text-xs text-charcoal">
                    {addrLine(o.shippingAddress) || "—"}
                  </td>
                  <td className="px-3 py-3 align-top">
                    <p className="mb-1 text-xs">{o.statusLabel}</p>
                    <select
                      disabled={pending}
                      defaultValue={o.status}
                      onChange={(e) => setStatus(o.id, e.target.value)}
                      className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                      {!STATUS_OPTIONS.includes(
                        o.status as (typeof STATUS_OPTIONS)[number],
                      ) ? (
                        <option value={o.status}>{o.status}</option>
                      ) : null}
                    </select>
                  </td>
                  <td className="px-3 py-3 align-top font-medium">
                    {o.isQuote ? "Quote" : o.totalLabel}
                  </td>
                  <td className="px-3 py-3 align-top">
                    {o.status !== "cancelled" &&
                    o.status !== "refunded" &&
                    o.status !== "completed" ? (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => rejectOrder(o)}
                        className="rounded-md border border-red-300 bg-red-50 px-2 py-1 text-xs font-semibold text-red-800"
                      >
                        Reject
                      </button>
                    ) : (
                      <span className="text-xs text-muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
