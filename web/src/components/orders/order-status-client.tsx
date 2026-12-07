"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { orderStatusLabel, type OrderStatus } from "@/lib/orders/status";
import { formatUsd } from "@/lib/pricing/engine";

type Props = {
  orderId: string;
  token: string | null;
};

type OrderPayload = {
  order: {
    id: string;
    status: OrderStatus;
    email: string;
    total_cents: number;
    subtotal_cents: number;
    shipping_cents: number;
    shipping_address: Record<string, unknown>;
    created_at: string;
  };
  items: {
    id: string;
    quantity: number;
    unit_price_cents: number;
    configuration_snapshot: Record<string, unknown>;
  }[];
  payments: { id: string; status: string; amount_cents: number }[];
  shipping: {
    id: string;
    status: string;
    carrier: string | null;
    tracking_number: string | null;
  }[];
};

export function OrderStatusClient({ orderId, token }: Props) {
  const [data, setData] = useState<OrderPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setBusy(true);
      try {
        const qs = token ? `?token=${encodeURIComponent(token)}` : "";
        const res = await fetch(`/api/orders/${orderId}${qs}`);
        const json = await res.json();
        if (!res.ok) {
          if (!cancelled) setError(json.error ?? "Could not load order");
          return;
        }
        if (!cancelled) {
          setData(json as OrderPayload);
          setError(null);
        }
      } catch {
        if (!cancelled) setError("Network error");
      } finally {
        if (!cancelled) setBusy(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [orderId, token]);

  if (busy) {
    return (
      <p className="mx-auto max-w-2xl px-4 py-16 text-muted">Loading order…</p>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <h1 className="font-display text-2xl font-semibold text-charcoal">
          Order unavailable
        </h1>
        <p className="mt-2 text-muted">{error ?? "Not found"}</p>
        <Link href="/account" className="mt-6 inline-block text-accent">
          Back to account
        </Link>
      </div>
    );
  }

  const { order, items, payments, shipping } = data;

  return (
    <div className="mx-auto max-w-2xl px-4 py-14 sm:px-6">
      <p className="text-sm font-semibold uppercase tracking-[0.16em] text-accent">
        Order status
      </p>
      <h1 className="mt-2 font-display text-3xl font-semibold text-charcoal">
        {orderStatusLabel(order.status)}
      </h1>
      <p className="mt-2 font-mono text-xs text-soft-gray">{order.id}</p>
      <p className="mt-1 text-sm text-muted">Receipt email: {order.email}</p>

      <dl className="mt-8 space-y-3 rounded-2xl border border-border bg-background-elevated p-5 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted">Total</dt>
          <dd className="font-semibold text-charcoal">
            {formatUsd(order.total_cents)}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">Subtotal</dt>
          <dd>{formatUsd(order.subtotal_cents)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">Shipping</dt>
          <dd>
            {order.shipping_cents > 0
              ? formatUsd(order.shipping_cents)
              : "Calculated at fulfillment"}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">Payment records</dt>
          <dd>
            {payments.length
              ? payments.map((p) => p.status).join(", ")
              : order.status === "pending_payment"
                ? "Awaiting Stripe confirmation"
                : "—"}
          </dd>
        </div>
      </dl>

      <h2 className="mt-10 font-display text-lg font-semibold text-charcoal">
        Items
      </h2>
      <ul className="mt-3 space-y-3">
        {items.map((item) => {
          const snap = item.configuration_snapshot as {
            shape?: string;
            nfc?: { enabled?: boolean };
          };
          return (
            <li
              key={item.id}
              className="rounded-xl border border-border bg-background-elevated p-4 text-sm"
            >
              <p className="font-medium text-charcoal">
                Qty {item.quantity} · {formatUsd(item.unit_price_cents)} each
              </p>
              <p className="mt-1 text-muted">
                {snap.shape ?? "keychain"}
                {snap.nfc?.enabled ? " · NFC" : ""}
              </p>
            </li>
          );
        })}
      </ul>

      <h2 className="mt-10 font-display text-lg font-semibold text-charcoal">
        Shipping
      </h2>
      {shipping.length === 0 ? (
        <p className="mt-2 text-sm text-muted">
          Label and tracking interfaces are prepared; carrier integration lands
          in a later phase. Address collected at Stripe Checkout.
        </p>
      ) : (
        <ul className="mt-3 space-y-2 text-sm">
          {shipping.map((s) => (
            <li key={s.id} className="rounded-xl border border-border p-3">
              {s.status}
              {s.carrier ? ` · ${s.carrier}` : ""}
              {s.tracking_number ? ` · ${s.tracking_number}` : ""}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-8 text-xs text-soft-gray">
        Placed {new Date(order.created_at).toLocaleString("en-US", {
          timeZone: "America/Chicago",
        })}{" "}
        (America/Chicago)
      </p>
    </div>
  );
}
