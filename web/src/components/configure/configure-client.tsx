"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CUSTOM_QUOTE_MIN_QTY,
  NFC_SURCHARGE_CENTS,
  formatUsd,
} from "@/config/pricing-2d";
import { useCart } from "@/components/cart/cart-provider";
import { quoteCartLine } from "@/lib/cart/quote-lines";
import { QuantityChooser } from "@/components/ui/quantity-chooser";
import { PricingSummary } from "@/components/ui/pricing-summary";
import { StoreNozzleLock } from "@/components/store/store-nozzle-lock";
import { StoreColorList } from "@/components/store/store-color-list";

type Props = {
  signedIn: boolean;
  userEmail: string | null;
  ownerTest?: boolean;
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
  ownerTest = false,
  filaments,
}: Props) {
  const router = useRouter();
  const { addLine, count } = useCart();
  const reorder = (initialReorder ?? {}) as {
    quantity?: number;
    nfc?: { enabled?: boolean; targetUrl?: string | null };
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
    () => quoteCartLine({ quantity, nfcEnabled }, { ownerTest }),
    [quantity, nfcEnabled, ownerTest],
  );

  function validateNfc(): Issue | null {
    if (!nfcEnabled) return null;
    const raw = nfcUrl.trim();
    if (!raw) {
      return {
        code: "nfc_url_required",
        message: "NFC needs a destination URL.",
        field: "nfcUrl",
      };
    }
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:") {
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
      notes: "",
      shape,
      cornerRoundness,
      holePlacement,
    });
    setAdded(true);
    router.push("/cart");
  }

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_0.9fr] lg:py-12">
      <section>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-charcoal">
          Quantity & NFC
        </h1>
        <p className="mt-2 max-w-xl text-sm text-muted">
          One design per line. Add more designs from the cart.
        </p>
        <StoreNozzleLock className="mt-3" />
        <div className="mt-4">
          <StoreColorList
            colors={filaments.map((f) => ({
              id: f.id,
              name: f.color_name,
              hex: f.color_hex,
            }))}
          />
        </div>

        <div className="mt-6 space-y-6">
          <div>
            <p className="text-sm font-medium text-charcoal">Quantity</p>
            <div className="mt-2">
              <QuantityChooser value={quantity} onChange={setQuantity} />
            </div>
          </div>

          <label className="flex items-start gap-3 text-sm font-medium text-charcoal">
            <input
              type="checkbox"
              checked={nfcEnabled}
              onChange={(e) => setNfcEnabled(e.target.checked)}
              className="mt-1 h-5 w-5 accent-[var(--accent)]"
            />
            <span>
              NFC tag (+{formatUsd(NFC_SURCHARGE_CENTS)} each)
              <span className="mt-1 block text-xs font-normal text-soft-gray">
                Link required when enabled.
              </span>
            </span>
          </label>

          {nfcEnabled ? (
            <label className="block text-sm font-medium text-charcoal">
              NFC link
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

          <div className="rounded-2xl border border-border bg-background-elevated p-4 lg:hidden">
            <PricingSummary
              quantity={quantity}
              nfcEnabled={nfcEnabled}
              quote={liveQuote}
              compact
              ownerTest={ownerTest}
            />
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={addToCart}
              className="min-h-12 w-full rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground sm:w-auto"
            >
              Add to cart
            </button>
            {count > 0 ? (
              <Link
                href="/cart"
                className="inline-flex min-h-12 items-center justify-center rounded-full border border-border px-5 py-3 text-sm font-semibold text-charcoal"
              >
                Cart ({count})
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
            ← Studio
          </Link>
          {" · "}
          <Link href="/designs" className="font-semibold text-accent">
            My Designs
          </Link>
          {quantity >= CUSTOM_QUOTE_MIN_QTY
            ? " · 100+ lines request a quote at checkout"
            : ""}
        </p>
      </section>

      <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
        <div className="overflow-hidden rounded-2xl border border-border">
          <div
            className="relative flex aspect-square items-center justify-center p-4 sm:p-6"
            style={{
              backgroundColor: "#c8c5be",
              backgroundImage:
                "linear-gradient(45deg, #9e9a91 25%, transparent 25%), linear-gradient(-45deg, #9e9a91 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #9e9a91 75%), linear-gradient(-45deg, transparent 75%, #9e9a91 75%)",
              backgroundSize: "16px 16px",
              backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
            }}
          >
            {previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewUrl}
                alt="Confirmed keychain design"
                className="max-h-full max-w-full object-contain drop-shadow-sm"
              />
            ) : (
              <div className="max-w-[16rem] rounded-xl bg-background/90 p-4 text-center backdrop-blur-sm">
                <p className="font-display text-lg font-semibold text-charcoal">
                  Your keychain design
                </p>
                <p className="mt-2 text-sm text-muted">
                  The confirmed studio design will show here.
                </p>
              </div>
            )}
          </div>
        </div>
        <div className="hidden rounded-2xl border border-border bg-background-elevated p-4 lg:block">
          <PricingSummary
            quantity={quantity}
            nfcEnabled={nfcEnabled}
            quote={liveQuote}
            ownerTest={ownerTest}
          />
        </div>
      </aside>
    </div>
  );
}
