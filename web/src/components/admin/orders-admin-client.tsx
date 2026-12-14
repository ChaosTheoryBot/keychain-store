"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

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

  if (orders.length === 0) {
    return (
      <p className="rounded-lg border border-border bg-background-elevated p-6 text-sm text-muted">
        No orders yet.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {message ? (
        <p className="text-sm text-red-700" role="alert">
          {message}
        </p>
      ) : null}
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
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr
                key={o.id}
                className={`border-b border-border/70 last:border-0 ${
                  o.isNew ? "bg-accent/5" : ""
                }`}
              >
                <td className="px-3 py-3 align-top">
                  <div className="flex flex-wrap gap-2">
                    {(o.lines?.length ? o.lines : [
                      {
                        itemId: o.id,
                        quantity: o.quantity,
                        nfcUrl: o.nfcUrl,
                        previewUrl: o.previewUrl,
                        designId: o.designId,
                      },
                    ]).map((line) => (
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
                </td>
                <td className="px-3 py-3 align-top">
                  <ul className="space-y-2">
                    {(o.lines?.length ? o.lines : [
                      {
                        itemId: o.id,
                        quantity: o.quantity,
                        nfcUrl: o.nfcUrl,
                        previewUrl: o.previewUrl,
                        designId: o.designId,
                      },
                    ]).map((line, idx) => (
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
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
