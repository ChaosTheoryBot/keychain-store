"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import {
  NFC_SURCHARGE_CENTS,
  formatUsd,
} from "@/config/pricing-2d";
import { useCart } from "@/components/cart/cart-provider";
import { AllSalesFinalNotice } from "@/components/legal/all-sales-final-notice";
import { lineNeedsCustomQuote, quoteCart } from "@/lib/cart/quote-lines";
import { QuantityChooser } from "@/components/ui/quantity-chooser";
import { PricingSummary } from "@/components/ui/pricing-summary";
import { StoreNozzleLock } from "@/components/store/store-nozzle-lock";
import { StoreColorList } from "@/components/store/store-color-list";
import { FILAMENT_INVENTORY } from "@/config/filament-inventory";
import { STORE_NOZZLE_MM } from "@/config/nozzle";

type Props = {
  signedIn: boolean;
  userEmail: string | null;
  ownerTest?: boolean;
  stripeConfigured: boolean;
  canceled?: boolean;
};

type Issue = { code: string; message: string };

export function CartClient({
  signedIn,
  userEmail,
  ownerTest = false,
  stripeConfigured,
  canceled,
}: Props) {
  const { lines, updateLine, removeLine, ready } = useCart();
  const [step, setStep] = useState<"cart" | "ship" | "pay">("cart");
  const [email, setEmail] = useState(userEmail ?? "");
  const [shipName, setShipName] = useState("");
  const [line1, setLine1] = useState("");
  const [line2, setLine2] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [postal, setPostal] = useState("");
  const [country, setCountry] = useState("US");
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [pending, startTransition] = useTransition();

  const priced = useMemo(
    () => quoteCart(lines, { ownerTest }),
    [lines, ownerTest],
  );
  const quoteLines = lines.filter((l) => lineNeedsCustomQuote(l, lines));
  const payLines = lines.filter((l) => !lineNeedsCustomQuote(l, lines));

  function validateLinesNfc(): Issue[] {
    const out: Issue[] = [];
    for (const line of lines) {
      if (!line.nfcEnabled) continue;
      const raw = line.nfcUrl.trim();
      if (!raw) {
        out.push({
          code: "nfc_url_required",
          message: "Each NFC line needs a destination URL.",
        });
        continue;
      }
      try {
        const u = new URL(raw);
        if (u.protocol !== "https:") {
          out.push({
            code: "nfc_url_protocol",
            message: "NFC URLs must start with https://",
          });
        }
      } catch {
        out.push({
          code: "nfc_url_invalid",
          message: "Enter a valid NFC URL (https://…).",
        });
      }
    }
    return out;
  }

  function goShip() {
    setError(null);
    setIssues([]);
    if (lines.length === 0) {
      setError("Your cart is empty.");
      return;
    }
    const nfcIssues = validateLinesNfc();
    if (nfcIssues.length) {
      setIssues(nfcIssues);
      setError(nfcIssues[0]!.message);
      return;
    }
    setStep("ship");
  }

  function goPay() {
    setError(null);
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email for the order.");
      return;
    }
    if (!shipName.trim() || !line1.trim() || !city.trim() || !postal.trim()) {
      setError("Complete the shipping address.");
      return;
    }
    setStep("pay");
  }

  function checkout() {
    setError(null);
    setIssues([]);
    const nfcIssues = validateLinesNfc();
    if (nfcIssues.length) {
      setIssues(nfcIssues);
      setError(nfcIssues[0]!.message);
      setStep("cart");
      return;
    }

    const shipping = {
      name: shipName.trim(),
      line1: line1.trim(),
      line2: line2.trim() || null,
      city: city.trim(),
      state: state.trim(),
      postal: postal.trim(),
      country,
    };

    // If any identical design is 250+, quote-request those lines (and only those).
    if (quoteLines.length > 0) {
      startTransition(() => {
        void (async () => {
          try {
            const res = await fetch("/api/orders/quote-request", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                email: email.trim().toLowerCase(),
                shipping,
                website: "", // honeypot
                lines: quoteLines.map((l) => ({
                  designId: l.designId,
                  quantity: l.quantity,
                  nfcEnabled: l.nfcEnabled,
                  nfcUrl: l.nfcEnabled ? l.nfcUrl.trim() : null,
                  notes: l.notes || undefined,
                  shape: l.shape,
                  cornerRoundness: l.cornerRoundness,
                  holePlacement: l.holePlacement,
                  nozzleMm: STORE_NOZZLE_MM,
                })),
              }),
            });
            const data = await res.json();
            if (!res.ok) {
              setError(data.error ?? "Quote request failed");
              return;
            }
            // Keep pay-eligible lines in cart; remove quoted lines.
            for (const l of quoteLines) removeLine(l.id);
            window.location.href = `/orders/${data.orderId}?token=${encodeURIComponent(data.publicToken)}&quote=1`;
          } catch {
            setError("Network error submitting quote request.");
          }
        })();
      });
      return;
    }

    if (payLines.length === 0) {
      setError("Nothing to check out.");
      return;
    }

    if (!stripeConfigured) {
      setError(
        "Stripe test keys are not set yet. Checkout is disabled until we add them — you can still request 250+ quotes.",
      );
      return;
    }

    startTransition(() => {
      void (async () => {
        try {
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
            guestToken = gtData.guestToken ?? gtData.token;
          }

          const res = await fetch("/api/checkout/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: email.trim().toLowerCase(),
              guestToken,
              shippingAddress: shipping,
              lines: payLines.map((l) => ({
                designId: l.designId,
                quantity: l.quantity,
                nfcEnabled: l.nfcEnabled,
                nfcUrl: l.nfcEnabled ? l.nfcUrl.trim() : null,
                notes: l.notes || undefined,
                shape: l.shape,
                cornerRoundness: l.cornerRoundness,
                holePlacement: l.holePlacement,
                nozzleMm: STORE_NOZZLE_MM,
              })),
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            setError(data.error ?? "Checkout failed");
            if (data.issues) setIssues(data.issues as Issue[]);
            return;
          }
          // Keep cart until success page so cancel restores the same lines.
          window.location.href = data.checkoutUrl as string;
        } catch {
          setError("Network error starting checkout.");
        }
      })();
    });
  }

  if (!ready) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 text-sm text-muted">
        Loading cart…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:py-12">
      {canceled ? (
        <p className="mb-6 rounded-xl border border-border bg-warm-wash px-4 py-3 text-sm text-charcoal">
          Checkout canceled — your cart is still here. No charge was made.
        </p>
      ) : null}

      <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
        Cart
      </p>
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal">
        Your order lines
      </h1>
      <p className="mt-2 text-sm text-muted">
        One shipping address and one payment for the whole cart. Each line is
        one design × quantity (identical keychains). Bulk prices use the
        quantity of each identical design.
      </p>
      <StoreNozzleLock className="mt-3" />
      <div className="mt-4">
        <StoreColorList
          colors={FILAMENT_INVENTORY.map((f) => ({
            id: f.id,
            name: f.name,
            hex: f.hex,
          }))}
        />
      </div>

      <div className="mt-6 flex gap-2 text-xs font-semibold">
        {(["cart", "ship", "pay"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStep(s)}
            className={`min-h-10 flex-1 rounded-full px-2 py-2 capitalize ${
              step === s
                ? "bg-accent text-accent-foreground"
                : "border border-border text-charcoal"
            }`}
          >
            {s === "cart" ? "Lines" : s === "ship" ? "Ship" : "Pay"}
          </button>
        ))}
      </div>

      {step === "cart" ? (
        <div className="mt-6 space-y-4">
          {lines.length === 0 ? (
            <div className="rounded-2xl border border-border bg-background-elevated p-6 text-sm text-muted">
              Cart is empty.{" "}
              <Link href="/studio" className="font-semibold text-accent">
                Create a design
              </Link>{" "}
              or pick one from{" "}
              <Link href="/designs" className="font-semibold text-accent">
                My Designs
              </Link>
              .
            </div>
          ) : (
            lines.map((line) => {
              const q = priced.lines.find((p) => p.line.id === line.id)?.quote;
              return (
                <article
                  key={line.id}
                  className="rounded-2xl border border-border bg-background-elevated p-4"
                >
                  <div className="flex flex-col gap-4 sm:flex-row">
                    <div className="w-full max-w-[9rem] shrink-0">
                      {line.previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={line.previewUrl}
                          alt="Cart line design"
                          className="aspect-square w-full rounded-xl bg-warm-wash object-contain"
                        />
                      ) : (
                        <div className="aspect-square w-full rounded-xl bg-warm-wash" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-3">
                      <p className="text-sm text-muted">
                        {line.shape === "shape" ? "Shape" : "Contour"} · loop{" "}
                        {line.holePlacement.replaceAll("_", " ")}
                      </p>
                      <div>
                        <p className="text-sm font-medium text-charcoal">
                          Quantity
                        </p>
                        <div className="mt-2">
                          <QuantityChooser
                            value={line.quantity}
                            onChange={(quantity) =>
                              updateLine(line.id, { quantity })
                            }
                          />
                        </div>
                      </div>
                      <label className="flex items-start gap-2 text-sm text-charcoal">
                        <input
                          type="checkbox"
                          checked={line.nfcEnabled}
                          onChange={(e) =>
                            updateLine(line.id, {
                              nfcEnabled: e.target.checked,
                            })
                          }
                          className="mt-1 h-4 w-4 accent-[var(--accent)]"
                        />
                        NFC (+{formatUsd(NFC_SURCHARGE_CENTS)} each)
                      </label>
                      {line.nfcEnabled ? (
                        <label className="block text-sm font-medium text-charcoal">
                          NFC link
                          <input
                            type="url"
                            value={line.nfcUrl}
                            onChange={(e) =>
                              updateLine(line.id, { nfcUrl: e.target.value })
                            }
                            className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                          />
                        </label>
                      ) : null}
                      {q ? (
                        <PricingSummary
                          quantity={line.quantity}
                          nfcEnabled={line.nfcEnabled}
                          quote={q}
                          compact
                          ownerTest={ownerTest}
                          tierQuantity={q.ok ? q.tierQuantity : line.quantity}
                        />
                      ) : null}
                      <button
                        type="button"
                        onClick={() => removeLine(line.id)}
                        className="text-xs font-semibold text-red-700"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          )}

          {priced.checkoutOk ? (
            <p className="text-base font-semibold text-charcoal">
              Order subtotal {formatUsd(priced.subtotalCents)}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-3">
            <Link
              href="/designs"
              className="inline-flex min-h-12 items-center rounded-full border border-border px-5 py-3 text-sm font-semibold"
            >
              Add another design
            </Link>
            <button
              type="button"
              disabled={lines.length === 0}
              onClick={goShip}
              className="min-h-12 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
            >
              Continue to shipping
            </button>
          </div>
        </div>
      ) : null}

      {step === "ship" ? (
        <div className="mt-6 space-y-4">
          {!signedIn ? (
            <p className="rounded-xl border border-border bg-warm-wash px-3 py-2 text-sm text-charcoal">
              Cart stays in this browser through sign-in.{" "}
              <Link
                href={`/login?next=${encodeURIComponent("/cart")}`}
                className="font-semibold text-accent"
              >
                Sign in
              </Link>{" "}
              to attach the order to your account.
            </p>
          ) : null}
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
              onClick={() => setStep("cart")}
              className="min-h-12 rounded-full border border-border px-5 py-3 text-sm font-semibold"
            >
              Back
            </button>
            <button
              type="button"
              onClick={goPay}
              className="min-h-12 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground"
            >
              Review & pay
            </button>
          </div>
        </div>
      ) : null}

      {step === "pay" ? (
        <div className="mt-6 space-y-4">
          <div className="rounded-2xl border border-border bg-background-elevated p-4 text-sm">
            <p className="font-semibold text-charcoal">Order summary</p>
            <ul className="mt-2 space-y-2 text-muted">
              {priced.lines.map(({ line, quote }) => (
                <li key={line.id}>
                  Line {line.designId.slice(0, 8)}… · qty {line.quantity}
                  {line.nfcEnabled ? " · NFC" : ""} ·{" "}
                  {quote.ok && quote.needsQuote
                    ? "custom quote"
                    : quote.ok
                      ? formatUsd(quote.lineTotalCents)
                      : "—"}
                </li>
              ))}
              <li>
                Ship to {shipName}, {line1}
                {line2 ? `, ${line2}` : ""}, {city} {state} {postal}, {country}
              </li>
              <li>{email}</li>
            </ul>
            {priced.checkoutOk ? (
              <div className="mt-3 space-y-1 border-t border-border pt-3 text-charcoal">
                {priced.lines.map(({ line, quote }) =>
                  quote.ok && !quote.needsQuote ? (
                    <p key={`break-${line.id}`} className="text-muted">
                      {formatUsd(quote.unitPriceCents)} × {line.quantity}
                      {quote.nfcSurchargeCents
                        ? ` + NFC ${formatUsd(quote.nfcSurchargeCents)} × ${line.quantity}`
                        : ""}
                    </p>
                  ) : null,
                )}
                <p className="font-semibold">
                  Order subtotal {formatUsd(priced.subtotalCents)}
                </p>
                <p className="text-xs text-muted">
                  Shipping and sales tax are calculated separately at checkout.
                </p>
              </div>
            ) : priced.needsCustomQuote ? (
              <p className="mt-3 border-t border-border pt-3 text-charcoal">
                Includes a design with 250+ identical keychains — those submit
                as a custom quote
                {payLines.length
                  ? "; pay-eligible lines stay in cart after the quote request"
                  : ""}
                .
              </p>
            ) : null}
          </div>

          {!stripeConfigured && quoteLines.length === 0 ? (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Stripe test keys are not set. Checkout is disabled until we add
              them — 250+ quote requests still work.
            </p>
          ) : null}

          <AllSalesFinalNotice />

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setStep("ship")}
              className="min-h-12 rounded-full border border-border px-5 py-3 text-sm font-semibold"
            >
              Back
            </button>
            <button
              type="button"
              disabled={pending || lines.length === 0}
              onClick={checkout}
              className="min-h-12 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
            >
              {pending
                ? "Working…"
                : quoteLines.length > 0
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
    </div>
  );
}
