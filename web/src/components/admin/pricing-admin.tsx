"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

type Tier = {
  id: string;
  product_id: string;
  name: string;
  min_qty: number;
  max_qty: number | null;
  unit_price_cents: number;
  nfc_surcharge_cents: number;
  complexity_surcharge_cents: number;
  sort_order: number;
  is_active: boolean;
};

type Discount = {
  id: string;
  product_id: string | null;
  code: string | null;
  name: string;
  percent_off: number | null;
  amount_off_cents: number | null;
  is_active: boolean;
};

export function PricingAdmin({
  tiers,
  discounts,
  defaultProductId,
}: {
  tiers: Tier[];
  discounts: Discount[];
  defaultProductId: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [tier, setTier] = useState({
    id: "",
    product_id: defaultProductId,
    name: "",
    min_qty: 1,
    max_qty: "" as string | number,
    unit_price_cents: 1499,
    nfc_surcharge_cents: 500,
    complexity_surcharge_cents: 0,
    sort_order: 0,
    is_active: true,
  });
  const [discount, setDiscount] = useState({
    id: "",
    product_id: defaultProductId,
    code: "",
    name: "",
    percent_off: "" as string | number,
    amount_off_cents: "" as string | number,
    is_active: true,
  });

  function saveTier() {
    setError(null);
    startTransition(async () => {
      const res = await fetch("/api/admin/pricing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "tier",
          tier: {
            id: tier.id || undefined,
            product_id: tier.product_id,
            name: tier.name,
            min_qty: Number(tier.min_qty),
            max_qty:
              tier.max_qty === "" || tier.max_qty == null
                ? null
                : Number(tier.max_qty),
            unit_price_cents: Number(tier.unit_price_cents),
            nfc_surcharge_cents: Number(tier.nfc_surcharge_cents),
            complexity_surcharge_cents: Number(tier.complexity_surcharge_cents),
            sort_order: Number(tier.sort_order),
            is_active: tier.is_active,
          },
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Tier save failed");
        return;
      }
      setTier((t) => ({ ...t, id: "", name: "" }));
      router.refresh();
    });
  }

  function saveDiscount() {
    setError(null);
    startTransition(async () => {
      const percent =
        discount.percent_off === "" ? null : Number(discount.percent_off);
      const amount =
        discount.amount_off_cents === ""
          ? null
          : Number(discount.amount_off_cents);
      const res = await fetch("/api/admin/pricing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "discount",
          discount: {
            id: discount.id || undefined,
            product_id: discount.product_id || null,
            code: discount.code || null,
            name: discount.name,
            percent_off: percent,
            amount_off_cents: amount,
            is_active: discount.is_active,
          },
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Discount save failed");
        return;
      }
      setDiscount((d) => ({ ...d, id: "", name: "", code: "" }));
      router.refresh();
    });
  }

  return (
    <div className="space-y-10">
      <div>
        <h2 className="font-display text-xl font-semibold">Pricing admin</h2>
        <p className="mt-1 text-sm text-muted">
          Authoritative tiers and discounts live in Postgres — the storefront
          only displays server quotes.
        </p>
      </div>

      {error ? (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      <section className="space-y-4">
        <h3 className="font-display text-lg font-semibold">Tiers</h3>
        <div className="grid gap-3 rounded-lg border border-border bg-background-elevated p-4 sm:grid-cols-3">
          <label className="text-sm sm:col-span-3">
            <span className="text-muted">Name</span>
            <input
              className="mt-1 w-full rounded-md border border-border px-3 py-2"
              value={tier.name}
              onChange={(e) => setTier({ ...tier, name: e.target.value })}
            />
          </label>
          {(
            [
              ["min_qty", "Min qty"],
              ["max_qty", "Max qty (blank = open)"],
              ["unit_price_cents", "Unit ¢"],
              ["nfc_surcharge_cents", "NFC ¢"],
              ["complexity_surcharge_cents", "Complexity ¢"],
              ["sort_order", "Sort"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="text-sm">
              <span className="text-muted">{label}</span>
              <input
                type="number"
                className="mt-1 w-full rounded-md border border-border px-3 py-2"
                value={tier[key] as number | string}
                onChange={(e) =>
                  setTier({ ...tier, [key]: e.target.value })
                }
              />
            </label>
          ))}
          <button
            type="button"
            disabled={pending || !tier.name}
            onClick={saveTier}
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:bg-accent-hover disabled:opacity-50 sm:col-span-3"
          >
            {tier.id ? "Update tier" : "Add tier"}
          </button>
        </div>
        <ul className="divide-y divide-border rounded-lg border border-border bg-background-elevated text-sm">
          {tiers.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
            >
              <span>
                {t.name} · qty {t.min_qty}
                {t.max_qty != null ? `–${t.max_qty}` : "+"} ·{" "}
                {(t.unit_price_cents / 100).toFixed(2)} · NFC{" "}
                {(t.nfc_surcharge_cents / 100).toFixed(2)}
                {!t.is_active ? " · inactive" : ""}
              </span>
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() =>
                  setTier({
                    id: t.id,
                    product_id: t.product_id,
                    name: t.name,
                    min_qty: t.min_qty,
                    max_qty: t.max_qty ?? "",
                    unit_price_cents: t.unit_price_cents,
                    nfc_surcharge_cents: t.nfc_surcharge_cents,
                    complexity_surcharge_cents: t.complexity_surcharge_cents,
                    sort_order: t.sort_order,
                    is_active: t.is_active,
                  })
                }
              >
                Edit
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-4">
        <h3 className="font-display text-lg font-semibold">Discounts</h3>
        <div className="grid gap-3 rounded-lg border border-border bg-background-elevated p-4 sm:grid-cols-2">
          <label className="text-sm">
            <span className="text-muted">Name</span>
            <input
              className="mt-1 w-full rounded-md border border-border px-3 py-2"
              value={discount.name}
              onChange={(e) =>
                setDiscount({ ...discount, name: e.target.value })
              }
            />
          </label>
          <label className="text-sm">
            <span className="text-muted">Code</span>
            <input
              className="mt-1 w-full rounded-md border border-border px-3 py-2"
              value={discount.code}
              onChange={(e) =>
                setDiscount({ ...discount, code: e.target.value })
              }
            />
          </label>
          <label className="text-sm">
            <span className="text-muted">Percent off</span>
            <input
              type="number"
              className="mt-1 w-full rounded-md border border-border px-3 py-2"
              value={discount.percent_off}
              onChange={(e) =>
                setDiscount({ ...discount, percent_off: e.target.value })
              }
            />
          </label>
          <label className="text-sm">
            <span className="text-muted">Amount off (¢)</span>
            <input
              type="number"
              className="mt-1 w-full rounded-md border border-border px-3 py-2"
              value={discount.amount_off_cents}
              onChange={(e) =>
                setDiscount({ ...discount, amount_off_cents: e.target.value })
              }
            />
          </label>
          <button
            type="button"
            disabled={pending || !discount.name}
            onClick={saveDiscount}
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:bg-accent-hover disabled:opacity-50 sm:col-span-2"
          >
            {discount.id ? "Update discount" : "Add discount"}
          </button>
        </div>
        <ul className="divide-y divide-border rounded-lg border border-border bg-background-elevated text-sm">
          {discounts.map((d) => (
            <li key={d.id} className="px-4 py-3">
              {d.name}
              {d.code ? ` (${d.code})` : ""} ·{" "}
              {d.percent_off != null
                ? `${d.percent_off}%`
                : `${(Number(d.amount_off_cents) / 100).toFixed(2)} off`}
              {!d.is_active ? " · inactive" : ""}
            </li>
          ))}
          {discounts.length === 0 ? (
            <li className="px-4 py-3 text-muted">No discounts yet.</li>
          ) : null}
        </ul>
      </section>
    </div>
  );
}
