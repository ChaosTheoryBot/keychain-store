"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  DEFAULT_PRODUCT_ID,
  FONT_OPTIONS,
  HOLE_PLACEMENT_OPTIONS,
  NFC_MOUNT_OPTIONS,
  SHAPE_OPTIONS,
  FALLBACK_CONSTRAINTS,
} from "@/config/product";
import { brand } from "@/config/brand";
import { formatUsd } from "@/lib/pricing/engine";

type Filament = {
  id: string;
  color_name: string;
  color_hex: string;
};

type QuoteDisplay = {
  quote: {
    tierName: string;
    quantity: number;
    unitPriceCents: number;
    nfcSurchargeCents: number;
    complexitySurchargeCents: number;
    lineSubtotalCents: number;
    discountCents: number;
    totalCents: number;
  };
  display: {
    unit: string;
    total: string;
    nfc: string;
    complexity: string;
    discount: string;
  };
};

type Props = {
  signedIn: boolean;
  userEmail: string | null;
  designId: string | null;
  filaments: Filament[];
  stripeConfigured: boolean;
  initialReorder?: Record<string, unknown> | null;
};

type Issue = { code: string; message: string; field?: string };

export function ConfigureClient({
  signedIn,
  userEmail,
  designId,
  filaments,
  stripeConfigured,
  initialReorder,
}: Props) {
  const reorder = (initialReorder ?? {}) as {
    text?: string;
    font?: string;
    palette?: { hex: string; filamentId?: string | null; filamentName?: string | null }[];
    size?: { widthMm: number; heightMm: number; thicknessMm: number };
    shape?: string;
    holePlacement?: string;
    quantity?: number;
    nfc?: { enabled?: boolean; targetUrl?: string | null; mountType?: string };
    notes?: string;
  };

  const [text, setText] = useState(reorder.text ?? "");
  const [font, setFont] = useState(reorder.font ?? "Outfit");
  const [shape, setShape] = useState(reorder.shape ?? "silhouette");
  const [holePlacement, setHolePlacement] = useState(
    reorder.holePlacement ?? "top_center",
  );
  const [widthMm, setWidthMm] = useState(
    reorder.size?.widthMm ?? FALLBACK_CONSTRAINTS.default_width_mm,
  );
  const [heightMm, setHeightMm] = useState(
    reorder.size?.heightMm ?? FALLBACK_CONSTRAINTS.default_height_mm,
  );
  const [thicknessMm, setThicknessMm] = useState(
    reorder.size?.thicknessMm ?? FALLBACK_CONSTRAINTS.default_thickness_mm,
  );
  const [quantity, setQuantity] = useState(reorder.quantity ?? 1);
  const [nfcEnabled, setNfcEnabled] = useState(reorder.nfc?.enabled ?? false);
  const [nfcUrl, setNfcUrl] = useState(reorder.nfc?.targetUrl ?? "");
  const [nfcMount, setNfcMount] = useState(reorder.nfc?.mountType ?? "surface");
  const [notes, setNotes] = useState(reorder.notes ?? "");
  const [discountCode, setDiscountCode] = useState("");
  const [selectedFilaments, setSelectedFilaments] = useState<string[]>(() => {
    if (reorder.palette?.length) {
      return reorder.palette
        .map((p) => p.filamentId)
        .filter((id): id is string => Boolean(id));
    }
    return filaments.slice(0, 2).map((f) => f.id);
  });
  const [email, setEmail] = useState(userEmail ?? "");
  const [quote, setQuote] = useState<QuoteDisplay | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [checkoutBusy, setCheckoutBusy] = useState(false);

  const allowedHoles = useMemo(() => {
    const map = FALLBACK_CONSTRAINTS.allowed_hole_placements as Record<
      string,
      readonly string[]
    >;
    return map[shape] ?? ["top_center"];
  }, [shape]);

  const effectiveHolePlacement = allowedHoles.includes(holePlacement)
    ? holePlacement
    : (allowedHoles[0] ?? "top_center");

  const palette = useMemo(() => {
    const selected = filaments.filter((f) => selectedFilaments.includes(f.id));
    if (selected.length === 0) {
      return [{ hex: "#F5F5F0", filamentId: null, filamentName: "Default" }];
    }
    return selected.map((f) => ({
      hex: f.color_hex,
      filamentId: f.id,
      filamentName: f.color_name,
    }));
  }, [filaments, selectedFilaments]);

  const configuration = useMemo(
    () => ({
      productId: DEFAULT_PRODUCT_ID,
      designId,
      text,
      font,
      palette,
      size: { widthMm, heightMm, thicknessMm },
      shape,
      holePlacement: effectiveHolePlacement,
      quantity,
      nfc: {
        enabled: nfcEnabled,
        targetUrl: nfcEnabled ? nfcUrl : null,
        mountType: nfcEnabled ? nfcMount : "none",
      },
      notes,
      discountCode: discountCode || null,
    }),
    [
      designId,
      text,
      font,
      palette,
      widthMm,
      heightMm,
      thicknessMm,
      shape,
      effectiveHolePlacement,
      quantity,
      nfcEnabled,
      nfcUrl,
      nfcMount,
      notes,
      discountCode,
    ],
  );

  const refreshQuote = useCallback(() => {
    startTransition(async () => {
      setError(null);
      try {
        const res = await fetch("/api/pricing/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId: DEFAULT_PRODUCT_ID,
            quantity,
            nfcEnabled,
            discountCode: discountCode || null,
            configuration,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setQuote(null);
          setIssues(data.issues ?? []);
          setError(data.error ?? "Could not price this configuration");
          return;
        }
        setIssues([]);
        setQuote(data as QuoteDisplay);
      } catch {
        setError("Network error while pricing.");
      }
    });
  }, [quantity, nfcEnabled, discountCode, configuration]);

  useEffect(() => {
    const t = setTimeout(() => refreshQuote(), 200);
    return () => clearTimeout(t);
  }, [refreshQuote]);

  function toggleFilament(id: string) {
    setSelectedFilaments((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((x) => x !== id);
      }
      if (prev.length >= FALLBACK_CONSTRAINTS.max_colors) return prev;
      return [...prev, id];
    });
  }

  async function onCheckout() {
    setError(null);
    setCheckoutBusy(true);
    try {
      if (!stripeConfigured) {
        setError(
          "Stripe is not configured yet. Set test-mode STRIPE_SECRET_KEY and NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY.",
        );
        return;
      }

      // Guests mint a short-lived signed token; signed-in sessions skip it.
      let guestToken: string | null = null;
      const tokenRes = await fetch("/api/checkout/guest-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok) {
        setError(
          (tokenData as { error?: string }).error ??
            "Could not start guest checkout.",
        );
        return;
      }
      if (
        (tokenData as { mode?: string }).mode === "guest" &&
        typeof (tokenData as { guestToken?: string }).guestToken === "string"
      ) {
        guestToken = (tokenData as { guestToken: string }).guestToken;
      }

      const res = await fetch("/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, configuration, guestToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIssues(data.issues ?? []);
        setError(data.error ?? "Checkout failed");
        return;
      }
      window.location.href = data.checkoutUrl as string;
    } catch {
      setError("Network error starting checkout.");
    } finally {
      setCheckoutBusy(false);
    }
  }

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:py-14">
      <section className="animate-fade-up">
        <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
          Configure
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Make it yours
        </h1>
        <p className="mt-3 max-w-xl text-muted">
          Choose size, shape, colors, and optional NFC. Prices update from our
          server — never hardcoded in the browser.
        </p>

        {!designId ? (
          <p className="mt-4 rounded-2xl border border-border bg-warm-wash px-4 py-3 text-sm text-charcoal">
            Tip: approve artwork in the{" "}
            <Link href="/studio" className="font-semibold text-accent">
              Design Studio
            </Link>{" "}
            first, then return here. You can still order a blank/text keychain.
          </p>
        ) : (
          <p className="mt-4 text-sm text-muted">
            Linked design: <span className="font-mono text-xs">{designId}</span>
          </p>
        )}

        <label className="mt-8 block text-sm font-medium text-charcoal">
          Text on keychain
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={FALLBACK_CONSTRAINTS.max_text_length}
            className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2.5 text-sm outline-none ring-accent focus:ring-2"
            placeholder="Optional short text"
          />
        </label>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-charcoal">Font</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {FONT_OPTIONS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFont(f.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  font === f.id
                    ? "bg-accent text-white"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-charcoal">
            Color palette (max {FALLBACK_CONSTRAINTS.max_colors})
          </legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {filaments.map((f) => {
              const on = selectedFilaments.includes(f.id);
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => toggleFilament(f.id)}
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                    on
                      ? "border-accent bg-accent-muted text-charcoal"
                      : "border-border bg-background-elevated text-muted"
                  }`}
                >
                  <span
                    className="h-3 w-3 rounded-full border border-black/10"
                    style={{ background: f.color_hex }}
                  />
                  {f.color_name}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <label className="text-sm font-medium text-charcoal">
            Width (mm)
            <input
              type="number"
              min={FALLBACK_CONSTRAINTS.min_width_mm}
              max={FALLBACK_CONSTRAINTS.max_width_mm}
              value={widthMm}
              onChange={(e) => setWidthMm(Number(e.target.value))}
              className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2 text-sm"
            />
          </label>
          <label className="text-sm font-medium text-charcoal">
            Height (mm)
            <input
              type="number"
              min={FALLBACK_CONSTRAINTS.min_height_mm}
              max={FALLBACK_CONSTRAINTS.max_height_mm}
              value={heightMm}
              onChange={(e) => setHeightMm(Number(e.target.value))}
              className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2 text-sm"
            />
          </label>
          <label className="text-sm font-medium text-charcoal">
            Thickness (mm)
            <input
              type="number"
              min={FALLBACK_CONSTRAINTS.min_thickness_mm}
              max={FALLBACK_CONSTRAINTS.max_thickness_mm}
              step={0.5}
              value={thicknessMm}
              onChange={(e) => setThicknessMm(Number(e.target.value))}
              className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2 text-sm"
            />
          </label>
        </div>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-charcoal">Shape</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {SHAPE_OPTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setShape(s.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  shape === s.id
                    ? "bg-accent text-white"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-charcoal">
            Hole placement
          </legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {HOLE_PLACEMENT_OPTIONS.filter((h) =>
              allowedHoles.includes(h.id),
            ).map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => setHolePlacement(h.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  effectiveHolePlacement === h.id
                    ? "bg-accent text-white"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                {h.label}
              </button>
            ))}
          </div>
          {shape === "circle" ? (
            <p className="mt-2 text-xs text-soft-gray">
              Circles support top-center holes only.
            </p>
          ) : null}
        </fieldset>

        <label className="mt-6 block text-sm font-medium text-charcoal">
          Quantity
          <input
            type="number"
            min={1}
            max={FALLBACK_CONSTRAINTS.max_quantity}
            value={quantity}
            onChange={(e) => setQuantity(Number(e.target.value))}
            className="mt-2 w-full max-w-[10rem] rounded-xl border border-border bg-background-elevated px-3 py-2 text-sm"
          />
        </label>

        <div className="mt-6 rounded-2xl border border-border bg-background-elevated p-4">
          <label className="flex items-center gap-3 text-sm font-medium text-charcoal">
            <input
              type="checkbox"
              checked={nfcEnabled}
              onChange={(e) => setNfcEnabled(e.target.checked)}
              className="size-4 accent-[var(--accent)]"
            />
            NFC upgrade (URL programmed after print — physical testing pending)
          </label>
          {nfcEnabled ? (
            <div className="mt-4 space-y-3">
              <label className="block text-sm text-charcoal">
                Target URL (HTTPS)
                <input
                  value={nfcUrl}
                  onChange={(e) => setNfcUrl(e.target.value)}
                  placeholder="https://example.com/your-link"
                  className="mt-2 w-full rounded-xl border border-border px-3 py-2 text-sm"
                />
              </label>
              <fieldset>
                <legend className="text-sm text-charcoal">Mount</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {NFC_MOUNT_OPTIONS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setNfcMount(m.id)}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                        nfcMount === m.id
                          ? "bg-accent text-white"
                          : "border border-border text-charcoal"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>
          ) : null}
        </div>

        <label className="mt-6 block text-sm font-medium text-charcoal">
          Order notes
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={FALLBACK_CONSTRAINTS.max_notes_length}
            rows={3}
            className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2.5 text-sm"
            placeholder="Anything we should know for manufacturing?"
          />
        </label>

        <label className="mt-6 block text-sm font-medium text-charcoal">
          Discount code (optional)
          <input
            value={discountCode}
            onChange={(e) => setDiscountCode(e.target.value)}
            className="mt-2 w-full max-w-xs rounded-xl border border-border bg-background-elevated px-3 py-2 text-sm"
            placeholder="Admin-configured code"
          />
        </label>
      </section>

      <aside className="animate-fade-up-delay lg:sticky lg:top-24 lg:self-start">
        <div className="rounded-3xl border border-border bg-background-elevated p-6 shadow-[0_20px_50px_-40px_rgba(28,25,23,0.45)]">
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Price
          </h2>
          <p className="mt-1 text-xs text-soft-gray">
            Live quote from DB tiers · shipping separate · {brand.name}
          </p>

          {pending && !quote ? (
            <p className="mt-6 text-sm text-muted">Calculating…</p>
          ) : quote ? (
            <dl className="mt-6 space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Tier</dt>
                <dd className="font-medium text-charcoal">{quote.quote.tierName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Unit</dt>
                <dd className="text-charcoal">{quote.display.unit}</dd>
              </div>
              {quote.quote.nfcSurchargeCents > 0 ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">NFC / unit</dt>
                  <dd className="text-charcoal">{quote.display.nfc}</dd>
                </div>
              ) : null}
              {quote.quote.complexitySurchargeCents > 0 ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Complexity / unit</dt>
                  <dd className="text-charcoal">{quote.display.complexity}</dd>
                </div>
              ) : null}
              {quote.quote.discountCents > 0 ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Discount</dt>
                  <dd className="text-charcoal">−{quote.display.discount}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-4 border-t border-border pt-3 text-base">
                <dt className="font-semibold text-charcoal">Total</dt>
                <dd className="font-display text-2xl font-semibold text-accent">
                  {quote.display.total}
                </dd>
              </div>
              <p className="text-xs text-soft-gray">
                ≈ {formatUsd(Math.round(quote.quote.totalCents / quote.quote.quantity))}{" "}
                each before shipping
              </p>
            </dl>
          ) : (
            <p className="mt-6 text-sm text-muted">
              Adjust options to see a quote.
            </p>
          )}

          {issues.length ? (
            <ul className="mt-4 space-y-1 text-xs text-red-700" role="alert">
              {issues.map((i) => (
                <li key={i.code + i.message}>{i.message}</li>
              ))}
            </ul>
          ) : null}

          <label className="mt-8 block text-sm font-medium text-charcoal">
            Email for receipt
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="mt-2 w-full rounded-xl border border-border px-3 py-2.5 text-sm"
              placeholder="you@example.com"
            />
          </label>
          {!signedIn ? (
            <p className="mt-2 text-xs text-muted">
              Guest checkout is supported.{" "}
              <Link href="/signup?next=/configure" className="text-accent">
                Create an account
              </Link>{" "}
              to save order history.
            </p>
          ) : (
            <p className="mt-2 text-xs text-muted">Signed in as {userEmail}</p>
          )}

          <button
            type="button"
            disabled={checkoutBusy || !!issues.length || !quote}
            onClick={() => void onCheckout()}
            className="mt-6 w-full rounded-full bg-accent px-5 py-3 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
          >
            {checkoutBusy ? "Redirecting…" : "Continue to Stripe Checkout"}
          </button>

          {!stripeConfigured ? (
            <p className="mt-3 text-xs text-amber-800">
              Stripe test keys are not set on this environment. Checkout is
              disabled until the owner adds them.
            </p>
          ) : (
            <p className="mt-3 text-xs text-soft-gray">
              Hosted Stripe Checkout · card data never touches our servers ·
              receipt emailed by Stripe
            </p>
          )}

          {error ? (
            <p className="mt-4 text-sm text-red-700" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
