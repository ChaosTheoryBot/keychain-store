"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatUsd } from "@/lib/pricing/engine";
import { orderStatusLabel, type OrderStatus } from "@/lib/orders/status";
import { brand } from "@/config/brand";

export type AccountOrder = {
  id: string;
  status: OrderStatus;
  total_cents: number;
  created_at: string;
  public_token: string;
  items: { id: string; quantity: number }[];
};

type Props = {
  email: string | null;
  role: string;
  orders: AccountOrder[];
};

export function AccountClient({ email, role, orders }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function reorder(orderId: string) {
    setError(null);
    setBusyId(orderId);
    try {
      const res = await fetch("/api/orders/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Reorder failed");
        return;
      }
      router.push(data.configurePath as string);
    } catch {
      setError("Network error");
    } finally {
      setBusyId(null);
    }
  }

  async function deleteAccount() {
    const ok = window.confirm(
      "Delete your account and personal data? This cannot be undone. Past orders stay for fulfillment with your profile detached.",
    );
    if (!ok) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Deletion failed");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Network error");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <h1 className="font-display text-3xl font-semibold text-charcoal">
        Your account
      </h1>
      <p className="mt-2 text-muted">
        Signed in as {email ?? "your account"} on {brand.name}.
      </p>

      <dl className="mt-10 space-y-4 rounded-2xl border border-border bg-background-elevated p-6 text-sm">
        <div>
          <dt className="text-soft-gray">Email</dt>
          <dd className="mt-1 text-charcoal">{email}</dd>
        </div>
        <div>
          <dt className="text-soft-gray">Role</dt>
          <dd className="mt-1 text-charcoal">{role}</dd>
        </div>
      </dl>

      <div className="mt-12 flex items-end justify-between gap-4">
        <h2 className="font-display text-xl font-semibold text-charcoal">
          Order history
        </h2>
        <Link href="/configure" className="text-sm font-semibold text-accent">
          New order
        </Link>
      </div>

      {orders.length === 0 ? (
        <p className="mt-4 text-sm text-muted">
          No orders yet.{" "}
          <Link href="/studio" className="font-semibold text-accent">
            Design
          </Link>{" "}
          then configure and checkout.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {orders.map((o) => (
            <li
              key={o.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-background-elevated p-4"
            >
              <div>
                <p className="text-sm font-semibold text-charcoal">
                  {orderStatusLabel(o.status)} · {formatUsd(o.total_cents)}
                </p>
                <p className="mt-1 font-mono text-xs text-soft-gray">{o.id}</p>
                <p className="mt-1 text-xs text-muted">
                  {new Date(o.created_at).toLocaleString("en-US", {
                    timeZone: "America/Chicago",
                  })}{" "}
                  (America/Chicago)
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  href={`/orders/${o.id}?token=${encodeURIComponent(o.public_token)}`}
                  className="rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-charcoal"
                >
                  Status
                </Link>
                <button
                  type="button"
                  disabled={busyId === o.id}
                  onClick={() => void reorder(o.id)}
                  className="rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground disabled:opacity-50"
                >
                  {busyId === o.id ? "…" : "Reorder"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {error ? (
        <p className="mt-6 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      <div className="mt-14 rounded-2xl border border-red-200 bg-red-50/60 p-5">
        <h2 className="text-sm font-semibold text-charcoal">Delete account</h2>
        <p className="mt-2 text-sm text-muted">
          Removes your login, designs, and personal profile. Order rows used for
          fulfillment may remain with the account link cleared.
        </p>
        <button
          type="button"
          disabled={deleting}
          onClick={() => void deleteAccount()}
          className="mt-4 rounded-full border border-red-300 px-4 py-2 text-sm font-semibold text-red-800 disabled:opacity-50"
        >
          {deleting ? "Deleting…" : "Delete my account"}
        </button>
      </div>
    </div>
  );
}
