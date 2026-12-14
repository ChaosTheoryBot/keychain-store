"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  DEFAULT_PRODUCT_ID,
  FALLBACK_CONSTRAINTS,
} from "@/config/product";
import {
  CUSTOM_QUOTE_MIN_QTY,
  FALLBACK_2D_TIERS,
  NFC_SURCHARGE_CENTS,
  formatUsd,
} from "@/config/pricing-2d";
import { PRINT_DEFAULTS } from "@/config/print-defaults";
import { DesignPreview2d } from "@/components/studio/design-preview-2d";
import { quotePrice } from "@/lib/pricing/engine";
import type { PricingTierRow } from "@/lib/pricing/types";

type Props = {
  signedIn: boolean;
  userEmail: string | null;
  designId: string | null;
  filaments: { id: string; color_name: string; color_hex: string }[];
  stripeConfigured: boolean;
  initialReorder?: Record<string, unknown> | null;
  designPreviewUrl?: string | null;
};

type QuoteOk = {
  ok: true;
  quote: {
    tierName: string;
    quantity: number;
    unitPriceCents: number;
    nfcSurchargeCents: number;
    lineSubtotalCents: number;
    totalCents: number;
  };
};

type Issue = { code: string; message: string; field?: string };

function toTier(): PricingTierRow[] {
  return FALLBACK_2D_TIERS.map((t) => ({
    id: t.id,
    product_id: DEFAULT_PRODUCT_ID,
    name: t.name,
    min_qty: t.min_qty,
    max_qty: t.max_qty,
    unit_price_cents: t.unit_price_cents,
    nfc_surcharge_cents: NFC_SURCHARGE_CENTS,
    complexity_surcharge_cents: 0,
    sort_order: t.sort_order,
    is_active: true,
  }));
}

export function ConfigureClient({
  signedIn,
  userEmail,
  designId,
  stripeConfigured,
  initialReorder,
  designPreviewUrl,
}: Props) {
  const reorder = (initialReorder ?? {}) as {
    quantity?: number;
    nfc?: { enabled?: boolean; targetUrl?: string | null };
    notes?: string;
    shipping?: {
      name?: string;
      line1?: string;
      line2?: string;
      city?: string;
      state?: string;
      postal?: string;
      country?: string;
    };
  };

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [quantity, setQuantity] = useState(
    Math.min(99, Math.max(1, reorder.quantity ?? 1)),
  );
  const [nfcEnabled, setNfcEnabled] = useState(reorder.nfc?.enabled ?? false);
  const [nfcUrl, setNfcUrl] = useState(reorder.nfc?.targetUrl ?? "");
  const [notes, setNotes] = useState(reorder.notes ?? "");
  const [email, setEmail] = useState(userEmail ?? "");
  const [shipName, setShipName] = useState(reorder.shipping?.name ?? "");
  const [line1, setLine1] = useState(reorder.shipping?.line1 ?? "");
  const [line2, setLine2] = useState(reorder.shipping?.line2 ?? "");
  const [city, setCity] = useState(reorder.shipping?.city ?? "");
  const [state, setState] = useState(reorder.shipping?.state ?? "");
  const [postal, setPostal] = useState(reorder.shipping?.postal ?? "");
  const [country, setCountry] = useState(reorder.shipping?.country ?? "US");
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [pending, startTransition] = useTransition();
  const [previewUrl, setPreviewUrl] = useState<string | null>(
    designPreviewUrl ?? null,
  );

  useEffect(() => {
    if (!designId || previewUrl) return;
    void (async () => {
      try {
        const res = await fetch("/api/studio/designs");
        if (!res.ok) return;
        const data = await res.json();
        const match = (data.designs ?? []).find(
          (d: { id: string }) => d.id === designId,
        );
        if (match?.previewUrl) setPreviewUrl(match.previewUrl as string);
      } catch {
        /* ignore */
      }
    })();
  }, [designId, previewUrl]);

  const liveQuote = useMemo(() => {
    return quotePrice(toTier(), {
      productId: DEFAULT_PRODUCT_ID,
      quantity,
      nfcEnabled,
      complexity: false,
    });
  }, [quantity, nfcEnabled]);

  const needsCustomQuote = quantity >= CUSTOM_QUOTE_MIN_QTY;

  const validateNfc = useCallback((): Issue | null => {
    if (!nfcEnabled) return null;
    const raw = nfcUrl.trim();
    if (!raw) {
      return {
        code: "nfc_url_required",
        message: "NFC requires a destination URL.",
        field: "nfcUrl",
      };
    }
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:" && u.protocol !== "http:") {
        return {
          code: "nfc_url_protocol",
          message: "NFC URL must start with https://",
          field: "nfcUrl",
        };
      }
    } catch {
      return {
        code: "nfc_url_invalid",
        message: "Enter a valid URL (https://…).",
        field: "nfcUrl",
      };
    }
    return null;
  }, [nfcEnabled, nfcUrl]);

  function goPay() {
    setError(null);
    setIssues([]);
    const nfcIssue = validateNfc();
    if (nfcIssue) {
      setIssues([nfcIssue]);
      setError(nfcIssue.message);
      setStep(1);
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email for the order.");
      setStep(2);
      return;
    }
    if (!shipName.trim() || !line1.trim() || !city.trim() || !postal.trim()) {
      setError("Complete the shipping address.");
      setStep(2);
      return;
    }

    if (needsCustomQuote) {
      startTransition(() => {
        void (async () => {
          try {
            const res = await fetch("/api/orders/quote-request", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                designId,
                email: email.trim().toLowerCase(),
                quantity,
                nfcEnabled,
                nfcUrl: nfcEnabled ? nfcUrl.trim() : null,
                notes,
                shipping: {
                  name: shipName.trim(),
                  line1: line1.trim(),
                  line2: line2.trim() || null,
                  city: city.trim(),
                  state: state.trim(),
                  postal: postal.trim(),
                  country,
                },
              }),
            });
            const data = await res.json();
            if (!res.ok) {
              setError(data.error ?? "Quote request failed");
              return;
            }
            window.location.href = `/orders/${data.orderId}?token=${encodeURIComponent(data.publicToken)}&quote=1`;
          } catch {
            setError("Network error submitting quote request.");
          }
        })();
      });
      return;
    }

    if (!stripeConfigured) {
      setError(
        "Stripe test keys are not set yet. Checkout is disabled until Shock adds them — the rest of the flow is ready to test.",
      );
      return;
    }

    startTransition(() => {
      void (async () => {
        try {
          const configuration = {
            productId: DEFAULT_PRODUCT_ID,
            designId: designId ?? undefined,
            quantity,
            shape: "contour",
            holePlacement: "top",
            cornerRoundness: 0.35,
            size: {
              widthMm: PRINT_DEFAULTS.widthMm,
              heightMm: PRINT_DEFAULTS.heightMm,
              thicknessMm: PRINT_DEFAULTS.thicknessMm,
            },
            nfc: {
              enabled: nfcEnabled,
              targetUrl: nfcEnabled ? nfcUrl.trim() : null,
              mountType: "surface",
            },
            notes: notes.trim() || undefined,
            shippingAddress: {
              name: shipName.trim(),
              line1: line1.trim(),
              line2: line2.trim() || null,
              city: city.trim(),
              state: state.trim(),
              postal: postal.trim(),
              country,
            },
            pivot: "2d_makerworld",
          };

          let guestToken: string | undefined;
          if (!signedIn) {
            const gt = await fetch("/api/checkout/guest-token", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email: email.trim().toLowerCase() }),
            });
            const gtData = await gt.json();
            if (!gt.ok) {
              setError(gtData.error ?? "Could not start guest checkout");
              return;
            }
            guestToken = gtData.token;
          }

          const res = await fetch("/api/checkout/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: email.trim().toLowerCase(),
              guestToken,
              configuration,
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            setError(data.error ?? "Checkout failed");
            if (data.issues) setIssues(data.issues as Issue[]);
            return;
          }
          window.location.href = data.checkoutUrl as string;
        } catch {
          setError("Network error starting checkout.");
        }
      })();
    });
  }

  const quote = liveQuote.ok ? (liveQuote as QuoteOk).quote : null;

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_0.9fr] lg:py-12">
      <section>
        <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
          Order
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal">
          Quantity, NFC & shipping
        </h1>
        <p className="mt-2 max-w-xl text-sm text-muted">
          Flat 2D designs only — Shock manufactures each confirmed image in
          MakerWorld. Phone-friendly steps below.
        </p>

        <div className="mt-6 flex gap-2 text-xs font-semibold">
          {[1, 2, 3].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setStep(n as 1 | 2 | 3)}
              className={`min-h-10 flex-1 rounded-full px-2 py-2 ${
                step === n
                  ? "bg-accent text-white"
                  : "border border-border text-charcoal"
              }`}
            >
              {n === 1 ? "Options" : n === 2 ? "Ship" : "Pay"}
            </button>
          ))}
        </div>

        {step === 1 ? (
          <div className="mt-6 space-y-6">
            <label className="block text-sm font-medium text-charcoal">
              Quantity
              <input
                type="number"
                min={1}
                max={FALLBACK_CONSTRAINTS.max_quantity}
                value={quantity}
                onChange={(e) =>
                  setQuantity(Math.max(1, Number(e.target.value) || 1))
                }
                className="mt-2 w-full max-w-[10rem] rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
              />
              <span className="mt-1 block text-xs text-soft-gray">
                1–4 $14.99 · 5–9 $12.99 · 10–24 $9.99 · 25–49 $7.99 · 50–99 $6.49
                · 100+ custom quote
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm font-medium text-charcoal">
              <input
                type="checkbox"
                checked={nfcEnabled}
                onChange={(e) => setNfcEnabled(e.target.checked)}
                className="mt-1 h-5 w-5 accent-[var(--accent)]"
              />
              <span>
                Add NFC tag (+{formatUsd(NFC_SURCHARGE_CENTS)} each)
                <span className="mt-1 block text-xs font-normal text-soft-gray">
                  Same $3 upcharge at every quantity.
                </span>
              </span>
            </label>

            {nfcEnabled ? (
              <label className="block text-sm font-medium text-charcoal">
                NFC destination URL
                <input
                  type="url"
                  inputMode="url"
                  placeholder="https://yoursite.com/…"
                  value={nfcUrl}
                  onChange={(e) => setNfcUrl(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
                />
              </label>
            ) : null}

            <label className="block text-sm font-medium text-charcoal">
              Notes for Shock (optional)
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value.slice(0, 500))}
                rows={3}
                className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2 text-sm"
              />
            </label>

            <button
              type="button"
              onClick={() => setStep(2)}
              className="min-h-12 w-full rounded-full bg-accent px-5 py-3 text-sm font-semibold text-white sm:w-auto"
            >
              Continue to shipping
            </button>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="mt-6 space-y-4">
            <label className="block text-sm font-medium text-charcoal">
              Email
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
              />
            </label>
            <label className="block text-sm font-medium text-charcoal">
              Full name
              <input
                value={shipName}
                onChange={(e) => setShipName(e.target.value)}
                autoComplete="name"
                className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
              />
            </label>
            <label className="block text-sm font-medium text-charcoal">
              Address line 1
              <input
                value={line1}
                onChange={(e) => setLine1(e.target.value)}
                autoComplete="address-line1"
                className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
              />
            </label>
            <label className="block text-sm font-medium text-charcoal">
              Address line 2
              <input
                value={line2}
                onChange={(e) => setLine2(e.target.value)}
                autoComplete="address-line2"
                className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-charcoal">
                City
                <input
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  autoComplete="address-level2"
                  className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
                />
              </label>
              <label className="block text-sm font-medium text-charcoal">
                State
                <input
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                  autoComplete="address-level1"
                  className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
                />
              </label>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-charcoal">
                Postal code
                <input
                  value={postal}
                  onChange={(e) => setPostal(e.target.value)}
                  autoComplete="postal-code"
                  className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
                />
              </label>
              <label className="block text-sm font-medium text-charcoal">
                Country
                <select
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base"
                >
                  <option value="US">United States</option>
                  <option value="CA">Canada</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="min-h-12 rounded-full border border-border px-5 py-3 text-sm font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="min-h-12 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-white"
              >
                Review & pay
              </button>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="mt-6 space-y-4">
            <div className="rounded-2xl border border-border bg-background-elevated p-4 text-sm">
              <p className="font-semibold text-charcoal">Order summary</p>
              <ul className="mt-2 space-y-1 text-muted">
                <li>Qty {quantity}</li>
                <li>
                  NFC{" "}
                  {nfcEnabled
                    ? `yes → ${nfcUrl.trim() || "(missing URL)"}`
                    : "no"}
                </li>
                <li>
                  Ship to {shipName}, {line1}
                  {line2 ? `, ${line2}` : ""}, {city} {state} {postal}, {country}
                </li>
                <li>{email}</li>
              </ul>
            </div>
            {!stripeConfigured && !needsCustomQuote ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Stripe test keys are not set on this environment. Checkout is
                disabled until Shock adds them — you can still walk the flow and
                submit 100+ quote requests.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="min-h-12 rounded-full border border-border px-5 py-3 text-sm font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={goPay}
                className="min-h-12 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-white disabled:opacity-50"
              >
                {pending
                  ? "Working…"
                  : needsCustomQuote
                    ? "Request custom quote"
                    : "Continue to Stripe Checkout"}
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <p className="mt-4 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        {issues.length ? (
          <ul className="mt-2 space-y-1 text-xs text-red-700">
            {issues.map((i) => (
              <li key={i.code + i.message}>{i.message}</li>
            ))}
          </ul>
        ) : null}

        <p className="mt-8 text-xs text-muted">
          <Link href="/studio" className="font-semibold text-accent">
            ← Back to Studio
          </Link>
          {" · "}
          <Link href="/designs" className="font-semibold text-accent">
            My Designs
          </Link>
        </p>
      </section>

      <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
        <DesignPreview2d imageUrl={previewUrl} title="Order design" />
        <div className="rounded-2xl border border-border bg-background-elevated p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
            Live price
          </p>
          {needsCustomQuote ? (
            <p className="mt-2 text-sm text-charcoal">
              100+ units — request a custom quote (no checkout).
              {nfcEnabled
                ? ` NFC would still be ${formatUsd(NFC_SURCHARGE_CENTS)} each if quoted.`
                : ""}
            </p>
          ) : quote ? (
            <dl className="mt-3 space-y-1 text-sm text-charcoal">
              <div className="flex justify-between gap-3">
                <dt>
                  {quote.quantity} × {formatUsd(quote.unitPriceCents)} ({quote.tierName})
                </dt>
                <dd>{formatUsd(quote.unitPriceCents * quote.quantity)}</dd>
              </div>
              {nfcEnabled ? (
                <div className="flex justify-between gap-3">
                  <dt>
                    NFC {quote.quantity} × {formatUsd(NFC_SURCHARGE_CENTS)}
                  </dt>
                  <dd>
                    {formatUsd(NFC_SURCHARGE_CENTS * quote.quantity)}
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-3 border-t border-border pt-2 font-semibold">
                <dt>Total</dt>
                <dd>{formatUsd(quote.totalCents)}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-2 text-sm text-red-700">
              {!liveQuote.ok ? liveQuote.error : "Unable to quote"}
            </p>
          )}
          <p className="mt-3 text-xs text-muted">
            Shipping calculated at checkout / fulfillment. Prices exclude tax.
          </p>
        </div>
      </aside>
    </div>
  );
}
