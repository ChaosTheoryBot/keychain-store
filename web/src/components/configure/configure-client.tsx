"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FALLBACK_CONSTRAINTS,
} from "@/config/product";
import {
  CUSTOM_QUOTE_MIN_QTY,
  NFC_SURCHARGE_CENTS,
  formatUsd,
} from "@/config/pricing-2d";
import { DesignPreview2d } from "@/components/studio/design-preview-2d";
import { useCart } from "@/components/cart/cart-provider";
import { quoteCartLine } from "@/lib/cart/quote-lines";

type Props = {
  signedIn: boolean;
  userEmail: string | null;
  designId: string | null;
  filaments: { id: string; color_name: string; color_hex: string }[];
  stripeConfigured: boolean;
  initialReorder?: Record<string, unknown> | null;
  designPreviewUrl?: string | null;
};

type Issue = { code: string; message: string; field?: string };

export function ConfigureClient({
  designId,
  initialReorder,
  designPreviewUrl,
}: Props) {
  const router = useRouter();
  const { addLine, count } = useCart();
  const reorder = (initialReorder ?? {}) as {
    quantity?: number;
    nfc?: { enabled?: boolean; targetUrl?: string | null };
    notes?: string;
    shape?: string;
    cornerRoundness?: number;
    holePlacement?: string;
  };
  const shape =
    reorder.shape === "shape" ? ("shape" as const) : ("contour" as const);
  const cornerRoundness =
    typeof reorder.cornerRoundness === "number"
      ? Math.min(1, Math.max(0, reorder.cornerRoundness))
      : 0.35;
  const holePlacement =
    reorder.holePlacement === "left" ||
    reorder.holePlacement === "right" ||
    reorder.holePlacement === "bottom"
      ? reorder.holePlacement
      : ("top" as const);

  const [quantity, setQuantity] = useState(
    Math.max(1, reorder.quantity ?? 1),
  );
  const [nfcEnabled, setNfcEnabled] = useState(reorder.nfc?.enabled ?? false);
  const [nfcUrl, setNfcUrl] = useState(reorder.nfc?.targetUrl ?? "");
  const [notes, setNotes] = useState(reorder.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [added, setAdded] = useState(false);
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

  const liveQuote = useMemo(
    () => quoteCartLine({ quantity, nfcEnabled }),
    [quantity, nfcEnabled],
  );

  function validateNfc(): Issue | null {
    if (!nfcEnabled) return null;
    const raw = nfcUrl.trim();
    if (!raw) {
      return {
        code: "nfc_url_required",
        message: "NFC requires a destination URL for this line.",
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
  }

  function addToCart() {
    setError(null);
    setIssues([]);
    setAdded(false);

    if (!designId) {
      setError("Pick a design from Studio or My Designs first.");
      return;
    }

    const nfcIssue = validateNfc();
    if (nfcIssue) {
      setIssues([nfcIssue]);
      setError(nfcIssue.message);
      return;
    }

    addLine({
      designId,
      previewUrl,
      quantity,
      nfcEnabled,
      nfcUrl: nfcEnabled ? nfcUrl.trim() : "",
      notes: notes.trim(),
      shape,
      cornerRoundness,
      holePlacement,
    });
    setAdded(true);
    router.push("/cart");
  }

  const needsCustomQuote = quantity >= CUSTOM_QUOTE_MIN_QTY;

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_0.9fr] lg:py-12">
      <section>
        <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
          Order line
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal">
          Quantity & NFC
        </h1>
        <p className="mt-2 max-w-xl text-sm text-muted">
          Every keychain on this line is identical — one design, one quantity,
          one NFC choice. Add more designs as separate cart lines.
        </p>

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
              · 100+ custom quote (per line)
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
                Same $3 upcharge at every quantity. Link required when enabled.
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

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={addToCart}
              className="min-h-12 w-full rounded-full bg-accent px-5 py-3 text-sm font-semibold text-white sm:w-auto"
            >
              Add to cart
            </button>
            {count > 0 ? (
              <Link
                href="/cart"
                className="inline-flex min-h-12 items-center justify-center rounded-full border border-border px-5 py-3 text-sm font-semibold text-charcoal"
              >
                View cart ({count})
              </Link>
            ) : null}
          </div>

          {added ? (
            <p className="text-sm text-accent" role="status">
              Added — opening cart…
            </p>
          ) : null}
        </div>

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
        <DesignPreview2d
          imageUrl={previewUrl}
          title="Line design"
          shape={shape}
          cornerRoundness={cornerRoundness}
          holePlacement={holePlacement}
        />
        <p className="text-xs text-muted">
          {shape === "contour" ? "Contour" : "Shape"} · loop {holePlacement}
          {shape === "shape"
            ? ` · roundness ${Math.round(cornerRoundness * 100)}%`
            : ""}
        </p>
        <div className="rounded-2xl border border-border bg-background-elevated p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
            Line price
          </p>
          {needsCustomQuote ? (
            <p className="mt-2 text-sm text-charcoal">
              100+ on this line — add to cart, then request a custom quote at
              checkout.
              {nfcEnabled
                ? ` NFC would still be ${formatUsd(NFC_SURCHARGE_CENTS)} each if quoted.`
                : ""}
            </p>
          ) : liveQuote.ok && !liveQuote.needsQuote ? (
            <dl className="mt-3 space-y-1 text-sm text-charcoal">
              <div className="flex justify-between gap-3">
                <dt>
                  {liveQuote.quantity} × {formatUsd(liveQuote.unitPriceCents)} (
                  {liveQuote.tierName})
                </dt>
                <dd>
                  {formatUsd(liveQuote.unitPriceCents * liveQuote.quantity)}
                </dd>
              </div>
              {nfcEnabled ? (
                <div className="flex justify-between gap-3">
                  <dt>
                    NFC {liveQuote.quantity} × {formatUsd(NFC_SURCHARGE_CENTS)}
                  </dt>
                  <dd>
                    {formatUsd(NFC_SURCHARGE_CENTS * liveQuote.quantity)}
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-3 border-t border-border pt-2 font-semibold">
                <dt>Line total</dt>
                <dd>{formatUsd(liveQuote.lineTotalCents)}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-2 text-sm text-red-700">
              {!liveQuote.ok ? liveQuote.error : "Unable to quote"}
            </p>
          )}
          <p className="mt-3 text-xs text-muted">
            Pricing tiers apply per cart line. Shipping calculated at checkout.
          </p>
        </div>
      </aside>
    </div>
  );
}
