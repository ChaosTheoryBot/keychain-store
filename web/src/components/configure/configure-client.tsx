"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  DEFAULT_PRODUCT_ID,
  FINISH_OPTIONS,
  FONT_OPTIONS,
  HOLE_PLACEMENT_OPTIONS,
  FALLBACK_CONSTRAINTS,
  SHAPE_OPTIONS,
  finishRaiseMm,
  normalizeFinish,
  normalizeHolePlacement,
  type FinishId,
  type HolePlacementId,
  type ShapeId,
} from "@/config/product";
import {
  AMS_MAX_FILAMENT_COLORS,
  PRINT_DEFAULTS,
} from "@/config/print-defaults";
import { brand } from "@/config/brand";
import { formatUsd } from "@/lib/pricing/engine";
import {
  ColorSwatchEditor,
  type SwatchColor,
} from "@/components/studio/color-swatch-editor";
import {
  UpgradesPanel,
  type NamePersonalizationState,
  type NfcUpgradeState,
} from "@/components/configure/upgrades-panel";
import {
  MIN_ORDER_SUBTOTAL_CENTS,
  nameSurchargePerUnitCents,
} from "@/config/upgrades";

const KeychainPreview = dynamic(
  () =>
    import("@/components/preview/keychain-preview").then(
      (m) => m.KeychainPreview,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="aspect-square animate-pulse rounded-2xl bg-warm-wash" />
    ),
  },
);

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
    nameSurchargeCents: number;
    complexitySurchargeCents: number;
    baseSubtotalCents: number;
    nameSubtotalCents: number;
    nfcSubtotalCents: number;
    lineSubtotalCents: number;
    effectiveUnitCents: number;
    discountCents: number;
    totalCents: number;
    meetsMinOrder: boolean;
    minOrderSubtotalCents: number;
  };
  display: {
    unit: string;
    effectiveUnit?: string;
    base?: string;
    total: string;
    nfc: string;
    name?: string;
    complexity: string;
    discount: string;
    minOrder?: string;
  };
  warnings?: { code: string; message: string }[];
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
    palette?: {
      hex: string;
      filamentId?: string | null;
      filamentName?: string | null;
    }[];
    size?: { widthMm: number; heightMm: number; thicknessMm: number };
    shape?: string;
    holePlacement?: string;
    quantity?: number;
    finish?: string;
    artworkHeightMm?: number;
    regionOverrides?: Record<string, boolean>;
    nfc?: { enabled?: boolean; targetUrl?: string | null; mountType?: string };
    notes?: string;
  };

  const [text, setText] = useState(reorder.text ?? "");
  const [font, setFont] = useState(reorder.font ?? "Outfit");
  const [holePlacement, setHolePlacement] = useState<HolePlacementId>(() =>
    normalizeHolePlacement(String(reorder.holePlacement ?? "top_center")),
  );
  const [shape, setShape] = useState<ShapeId>(() => {
    const raw = String(reorder.shape ?? "custom_contour");
    if (raw === "silhouette") return "custom_contour";
    if (
      raw === "custom_contour" ||
      raw === "circle" ||
      raw === "square" ||
      raw === "rectangle"
    ) {
      return raw;
    }
    return "custom_contour";
  });
  const [widthMm, setWidthMm] = useState(
    reorder.size?.widthMm ?? PRINT_DEFAULTS.widthMm,
  );
  const [heightMm, setHeightMm] = useState(
    reorder.size?.heightMm ?? PRINT_DEFAULTS.heightMm,
  );
  const thicknessMm = PRINT_DEFAULTS.thicknessMm;
  const [quantity, setQuantity] = useState(reorder.quantity ?? 1);
  const [namePersonalization, setNamePersonalization] =
    useState<NamePersonalizationState>(() => {
      const raw = (reorder as { namePersonalization?: Partial<NamePersonalizationState> })
        .namePersonalization;
      return {
        enabled: Boolean(raw?.enabled),
        mode: raw?.mode === "unique" ? "unique" : "same",
        sharedName: raw?.sharedName ?? reorder.text ?? "",
        names: Array.isArray(raw?.names) ? raw!.names! : [],
        font: raw?.font ?? "Outfit",
        textColorHex: raw?.textColorHex ?? "#1A1A1A",
        nameplateBgHex: raw?.nameplateBgHex ?? "#F5F5F0",
      };
    });
  const [nfcUpgrade, setNfcUpgrade] = useState<NfcUpgradeState>(() => ({
    enabled: reorder.nfc?.enabled ?? false,
    contentType: "website",
    destinationMode: "same",
    targetUrl: reorder.nfc?.targetUrl ?? "",
    destinations: [],
    mountType:
      (reorder.nfc?.mountType as NfcUpgradeState["mountType"]) ||
      (reorder.nfc?.enabled ? "embedded" : "none"),
  }));
  const nfcEnabled = nfcUpgrade.enabled;
  const nfcUrl = nfcUpgrade.targetUrl;
  const nfcMount = nfcUpgrade.mountType;
  const [finish, setFinish] = useState<FinishId>(() =>
    normalizeFinish(reorder.finish),
  );
  const [regionOverrides, setRegionOverrides] = useState<
    Record<string, boolean>
  >(() => {
    const raw = reorder.regionOverrides ?? {};
    return Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k.toUpperCase(), Boolean(v)]),
    );
  });
  const artworkHeightMm = finishRaiseMm(finish);
  const [notes, setNotes] = useState(reorder.notes ?? "");
  const [discountCode, setDiscountCode] = useState("");
  const [swatches, setSwatches] = useState<SwatchColor[]>(() => {
    if (reorder.palette?.length) {
      return reorder.palette.slice(0, AMS_MAX_FILAMENT_COLORS).map((p) => ({
        hex: p.hex,
        filamentId: p.filamentId,
        filamentName: p.filamentName,
      }));
    }
    return filaments.slice(0, 2).map((f) => ({
      hex: f.color_hex,
      filamentId: f.id,
      filamentName: f.color_name,
    }));
  });
  const [email, setEmail] = useState(userEmail ?? "");
  const [quote, setQuote] = useState<QuoteDisplay | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [artworkUrl, setArtworkUrl] = useState<string | null>(null);

  const allowedHoles =
    FALLBACK_CONSTRAINTS.allowed_hole_placements[shape] ??
    FALLBACK_CONSTRAINTS.allowed_hole_placements.custom_contour;
  const effectiveHolePlacement: HolePlacementId = (
    allowedHoles as readonly string[]
  ).includes(holePlacement)
    ? holePlacement
    : "top_center";

  useEffect(() => {
    if (!designId || !signedIn) return;
    void (async () => {
      try {
        const res = await fetch("/api/studio/designs");
        if (!res.ok) return;
        const data = await res.json();
        const match = (data.designs ?? []).find(
          (d: { id: string }) => d.id === designId,
        );
        if (match?.previewUrl) setArtworkUrl(match.previewUrl as string);
        const conv = match?.configuration?.conversion as
          | { palette?: SwatchColor[]; text?: string }
          | undefined;
        if (conv?.palette?.length) {
          setSwatches(conv.palette.slice(0, AMS_MAX_FILAMENT_COLORS));
        }
        if (typeof conv?.text === "string" && conv.text && !reorder.text) {
          setText(conv.text);
        }
      } catch {
        /* preview optional */
      }
    })();
  }, [designId, signedIn, reorder.text]);

  const palette = useMemo(() => {
    const selected = swatches.slice(0, AMS_MAX_FILAMENT_COLORS);
    if (selected.length === 0) {
      return [{ hex: "#F5F5F0", filamentId: "fil-white", filamentName: "White" }];
    }
    return selected.map((s) => ({
      hex: s.hex,
      filamentId: s.filamentId ?? null,
      filamentName: s.filamentName ?? null,
    }));
  }, [swatches]);

  // Keep unique-name / NFC destination arrays sized to quantity
  useEffect(() => {
    setNamePersonalization((prev) => {
      if (!prev.enabled || prev.mode !== "unique") return prev;
      const names = prev.names.slice(0, quantity);
      while (names.length < quantity) names.push("");
      if (names.length === prev.names.length) return prev;
      return { ...prev, names };
    });
    setNfcUpgrade((prev) => {
      if (!prev.enabled || prev.destinationMode !== "individual") return prev;
      const destinations = prev.destinations.slice(0, quantity);
      while (destinations.length < quantity) destinations.push("");
      if (destinations.length === prev.destinations.length) return prev;
      return { ...prev, destinations };
    });
  }, [quantity]);

  const configuration = useMemo(
    () => ({
      productId: DEFAULT_PRODUCT_ID,
      designId,
      text: namePersonalization.enabled
        ? namePersonalization.mode === "same"
          ? namePersonalization.sharedName
          : text
        : text,
      font: namePersonalization.enabled ? namePersonalization.font : font,
      palette,
      size: { widthMm, heightMm, thicknessMm },
      shape,
      holePlacement: effectiveHolePlacement,
      holeDiameterMm: PRINT_DEFAULTS.holeDiameterMm,
      borderMm: PRINT_DEFAULTS.borderMm,
      finish,
      artworkHeightMm,
      regionOverrides,
      maxColors: AMS_MAX_FILAMENT_COLORS,
      quantity,
      namePersonalization,
      nfc: {
        enabled: nfcEnabled,
        targetUrl: nfcEnabled ? nfcUrl : null,
        mountType: nfcEnabled ? nfcMount || "embedded" : "none",
        contentType: nfcUpgrade.contentType,
        destinationMode: nfcUpgrade.destinationMode,
        destinations: nfcUpgrade.destinations,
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
      finish,
      artworkHeightMm,
      regionOverrides,
      quantity,
      namePersonalization,
      nfcEnabled,
      nfcUrl,
      nfcMount,
      nfcUpgrade.contentType,
      nfcUpgrade.destinationMode,
      nfcUpgrade.destinations,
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
            namePersonalizationEnabled: namePersonalization.enabled,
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
  }, [
    quantity,
    nfcEnabled,
    namePersonalization.enabled,
    discountCode,
    configuration,
  ]);

  useEffect(() => {
    const t = setTimeout(() => refreshQuote(), 200);
    return () => clearTimeout(t);
  }, [refreshQuote]);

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

  const syncSize = (side: number) => {
    const clamped = Math.min(
      FALLBACK_CONSTRAINTS.max_width_mm,
      Math.max(FALLBACK_CONSTRAINTS.min_width_mm, side),
    );
    setWidthMm(clamped);
    setHeightMm(clamped);
  };

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:py-14">
      <section className="animate-fade-up">
        <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
          Adjust
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Simple keychain tweaks
        </h1>
        <p className="mt-3 max-w-xl text-muted">
          Your approved image was converted automatically. Change colors, name,
          ring position, and size — everything else uses safe P1S defaults (max{" "}
          {AMS_MAX_FILAMENT_COLORS} AMS colors total).
        </p>

        {!designId ? (
          <p className="mt-4 rounded-2xl border border-border bg-warm-wash px-4 py-3 text-sm text-charcoal">
            Tip: approve artwork in the{" "}
            <Link href="/studio" className="font-semibold text-accent">
              Design Studio
            </Link>{" "}
            first so we can run automatic conversion.
          </p>
        ) : (
          <p className="mt-4 text-sm text-muted">
            Linked design: <span className="font-mono text-xs">{designId}</span>
          </p>
        )}

        <div className="mt-8">
          <ColorSwatchEditor
            colors={swatches}
            filaments={filaments}
            onChange={setSwatches}
            maxColors={AMS_MAX_FILAMENT_COLORS}
          />
        </div>

        <label className="mt-8 block text-sm font-medium text-charcoal">
          Name / text
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={FALLBACK_CONSTRAINTS.max_text_length}
            className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2.5 text-sm outline-none ring-accent focus:ring-2"
            placeholder="Optional short name"
          />
          <span className="mt-1 block text-xs text-soft-gray">
            Text reuses a palette color — it does not add a 5th AMS slot.
          </span>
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

        <label className="mt-6 block text-sm font-medium text-charcoal">
          Size ({widthMm} mm)
          <input
            type="range"
            min={FALLBACK_CONSTRAINTS.min_width_mm}
            max={FALLBACK_CONSTRAINTS.max_width_mm}
            value={widthMm}
            onChange={(e) => syncSize(Number(e.target.value))}
            className="mt-2 w-full accent-[var(--accent)]"
          />
          <span className="text-xs text-soft-gray">
            Thickness {thicknessMm} mm · border {PRINT_DEFAULTS.borderMm} mm ·
            hole {PRINT_DEFAULTS.holeDiameterMm} mm with ≥
            {PRINT_DEFAULTS.holeWallMm} mm wall · max 60×60 mm · from $
            {(PRINT_DEFAULTS.basePriceCents / 100).toFixed(2)} (no multicolor
            surcharge)
          </span>
        </label>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-charcoal">
            Surface finish
          </legend>
          <p className="mt-1 text-xs text-soft-gray">
            Updates the live 3D relief immediately — no AI image request, no
            price change. Embossed is the default.
          </p>
          <div className="mt-3 grid grid-cols-3 gap-3">
            {FINISH_OPTIONS.map((f) => {
              const selected = finish === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFinish(f.id)}
                  aria-pressed={selected}
                  className={`rounded-2xl border px-3 py-3 text-left transition ${
                    selected
                      ? "border-accent bg-accent/10 ring-2 ring-accent"
                      : "border-border bg-background-elevated hover:border-charcoal/30"
                  }`}
                >
                  <span
                    className="mb-2 flex h-12 items-end justify-center gap-1"
                    aria-hidden
                  >
                    <FinishGlyph finish={f.id} active={selected} />
                  </span>
                  <span className="block text-sm font-semibold text-charcoal">
                    {f.label}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-soft-gray">
                    {f.description}
                  </span>
                </button>
              );
            })}
          </div>
          {finish !== "flat" && swatches.length > 1 ? (
            <div className="mt-3 rounded-2xl border border-border bg-background-elevated p-3">
              <p className="text-xs font-medium text-charcoal">
                Raised regions (optional override)
              </p>
              <p className="mt-0.5 text-[11px] text-soft-gray">
                Background stays flush by default. Toggle other colors to raise
                or flatten without regenerating art.
              </p>
              <ul className="mt-2 space-y-1.5">
                {swatches.map((s, i) => {
                  const key = s.hex.toUpperCase();
                  const defaultRaised = i > 0;
                  const raised =
                    key in regionOverrides
                      ? regionOverrides[key]!
                      : defaultRaised;
                  return (
                    <li
                      key={key}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="flex items-center gap-2 text-charcoal">
                        <span
                          className="inline-block h-3.5 w-3.5 rounded-sm border border-border"
                          style={{ backgroundColor: s.hex }}
                          aria-hidden
                        />
                        {s.filamentName ?? s.hex}
                        {i === 0 ? " (background)" : ""}
                      </span>
                      <label className="flex items-center gap-1.5 text-soft-gray">
                        <input
                          type="checkbox"
                          checked={raised}
                          onChange={(e) =>
                            setRegionOverrides((prev) => ({
                              ...prev,
                              [key]: e.target.checked,
                            }))
                          }
                        />
                        Raised
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-charcoal">
            Keychain shape
          </legend>
          <p className="mt-1 text-xs text-soft-gray">
            Deterministic geometry — changing shape updates the live preview
            without regenerating AI art. No price change.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {SHAPE_OPTIONS.map((s) => {
              const selected = shape === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setShape(s.id)}
                  aria-pressed={selected}
                  className={`rounded-2xl border px-3 py-3 text-left transition ${
                    selected
                      ? "border-accent bg-accent/10 ring-2 ring-accent"
                      : "border-border bg-background-elevated hover:border-charcoal/30"
                  }`}
                >
                  <span
                    className="mb-2 flex h-12 items-center justify-center"
                    aria-hidden
                  >
                    <ShapeGlyph shape={s.id} active={selected} />
                  </span>
                  <span className="block text-sm font-semibold text-charcoal">
                    {s.label}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-soft-gray">
                    {s.description}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-charcoal">
            Key ring position
          </legend>
          <p className="mt-1 text-xs text-soft-gray">
            Relocates the integrated ring attachment and 5 mm hole immediately.
            No extra charge.
          </p>
          <div className="mt-3 grid grid-cols-3 gap-3">
            {HOLE_PLACEMENT_OPTIONS.filter((h) =>
              (allowedHoles as readonly string[]).includes(h.id),
            ).map((h) => {
              const selected = effectiveHolePlacement === h.id;
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setHolePlacement(h.id)}
                  aria-pressed={selected}
                  className={`rounded-2xl border px-3 py-3 text-left transition ${
                    selected
                      ? "border-accent bg-accent/10 ring-2 ring-accent"
                      : "border-border bg-background-elevated hover:border-charcoal/30"
                  }`}
                >
                  <span
                    className="mb-2 flex h-12 items-center justify-center"
                    aria-hidden
                  >
                    <RingGlyph position={h.id} active={selected} />
                  </span>
                  <span className="block text-sm font-semibold text-charcoal">
                    {h.label}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-soft-gray">
                    {h.description}
                  </span>
                </button>
              );
            })}
          </div>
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

        <UpgradesPanel
          quantity={quantity}
          namePersonalization={namePersonalization}
          onNameChange={setNamePersonalization}
          nfc={nfcUpgrade}
          onNfcChange={setNfcUpgrade}
          inventoryHexes={filaments.map((f) => f.color_hex)}
          widthMm={widthMm}
          heightMm={heightMm}
          thicknessMm={thicknessMm}
          shape={shape}
        />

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

      <aside className="animate-fade-up-delay space-y-6 lg:sticky lg:top-24 lg:self-start">
        <KeychainPreview
          controlled
          colors={palette.map((p) => ({ hex: p.hex }))}
          widthMm={widthMm}
          heightMm={heightMm}
          thicknessMm={thicknessMm}
          holeDiameterMm={PRINT_DEFAULTS.holeDiameterMm}
          borderMm={PRINT_DEFAULTS.borderMm}
          shape={shape}
          holePlacement={effectiveHolePlacement}
          artworkUrl={artworkUrl}
          nameText={text || undefined}
          artworkHeightMm={artworkHeightMm}
          finishLabel={
            FINISH_OPTIONS.find((f) => f.id === finish)?.label ?? "Embossed"
          }
        />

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
                <dd className="font-medium text-charcoal">
                  {quote.quote.tierName}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Base ({quote.quote.tierName})</dt>
                <dd className="text-charcoal">
                  {quote.display.base ?? quote.display.unit}
                </dd>
              </div>
              {quote.quote.nameSubtotalCents > 0 ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">
                    Names (+
                    {formatUsd(quote.quote.nameSurchargeCents)}
                    /ea)
                  </dt>
                  <dd className="text-charcoal">
                    {quote.display.name ??
                      formatUsd(quote.quote.nameSubtotalCents)}
                  </dd>
                </div>
              ) : null}
              {quote.quote.nfcSubtotalCents > 0 ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Embedded NFC</dt>
                  <dd className="text-charcoal">{quote.display.nfc}</dd>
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
                {quote.display.effectiveUnit ??
                  formatUsd(quote.quote.effectiveUnitCents)}{" "}
                each · min order{" "}
                {quote.display.minOrder ??
                  formatUsd(MIN_ORDER_SUBTOTAL_CENTS)}
              </p>
              {!quote.quote.meetsMinOrder ? (
                <p className="text-xs text-amber-800" role="status">
                  Add quantity or upgrades to reach the{" "}
                  {formatUsd(quote.quote.minOrderSubtotalCents)} minimum
                  (now {formatUsd(quote.quote.lineSubtotalCents)}). Name band{" "}
                  {formatUsd(nameSurchargePerUnitCents(quantity))}/ea when
                  enabled.
                </p>
              ) : null}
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
          {quote?.warnings?.length ? (
            <ul className="mt-2 space-y-1 text-xs text-amber-800" role="status">
              {quote.warnings.map((w) => (
                <li key={w.code}>{w.message}</li>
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
            disabled={
              checkoutBusy ||
              !!issues.length ||
              !quote ||
              !quote.quote.meetsMinOrder
            }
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

function ShapeGlyph({ shape, active }: { shape: ShapeId; active: boolean }) {
  const stroke = active ? "var(--accent)" : "#78716C";
  const fill = active ? "color-mix(in srgb, var(--accent) 18%, white)" : "#F5F5F0";
  if (shape === "circle") {
    return (
      <svg width="40" height="40" viewBox="0 0 40 40">
        <circle cx="20" cy="22" r="12" fill={fill} stroke={stroke} strokeWidth="2" />
      </svg>
    );
  }
  if (shape === "square") {
    return (
      <svg width="40" height="40" viewBox="0 0 40 40">
        <rect x="10" y="12" width="20" height="20" rx="2" fill={fill} stroke={stroke} strokeWidth="2" />
      </svg>
    );
  }
  if (shape === "rectangle") {
    return (
      <svg width="40" height="40" viewBox="0 0 40 40">
        <rect x="6" y="14" width="28" height="16" rx="2" fill={fill} stroke={stroke} strokeWidth="2" />
      </svg>
    );
  }
  // custom contour — irregular blob
  return (
    <svg width="40" height="40" viewBox="0 0 40 40">
      <path
        d="M20 8c4 0 9 3 10 8 1 4-1 7-3 9-2 2-5 4-7 4s-6-1-8-4c-3-3-4-7-3-10 1-4 6-7 11-7z"
        fill={fill}
        stroke={stroke}
        strokeWidth="2"
      />
    </svg>
  );
}

function RingGlyph({
  position,
  active,
}: {
  position: HolePlacementId;
  active: boolean;
}) {
  const stroke = active ? "var(--accent)" : "#78716C";
  const fill = active ? "color-mix(in srgb, var(--accent) 18%, white)" : "#F5F5F0";
  const hole =
    position === "left_side"
      ? { cx: 8, cy: 20 }
      : position === "right_side"
        ? { cx: 32, cy: 20 }
        : { cx: 20, cy: 8 };
  return (
    <svg width="40" height="40" viewBox="0 0 40 40">
      <rect x="12" y="12" width="16" height="18" rx="3" fill={fill} stroke={stroke} strokeWidth="2" />
      <circle cx={hole.cx} cy={hole.cy} r="4.5" fill="none" stroke={stroke} strokeWidth="2" />
      <circle cx={hole.cx} cy={hole.cy} r="2" fill="#fff" stroke={stroke} strokeWidth="1.5" />
    </svg>
  );
}

function FinishGlyph({
  finish,
  active,
}: {
  finish: FinishId;
  active: boolean;
}) {
  const stroke = active ? "var(--accent)" : "#78716C";
  const base = active ? "color-mix(in srgb, var(--accent) 18%, white)" : "#F5F5F0";
  const raise =
    finish === "deep_embossed" ? 10 : finish === "embossed" ? 6 : 1;
  return (
    <svg width="40" height="40" viewBox="0 0 40 40">
      <rect
        x="8"
        y="22"
        width="24"
        height="10"
        rx="2"
        fill={base}
        stroke={stroke}
        strokeWidth="2"
      />
      <rect
        x="14"
        y={22 - raise}
        width="12"
        height={raise + 2}
        rx="1"
        fill={stroke}
        opacity={finish === "flat" ? 0.35 : 0.85}
      />
    </svg>
  );
}
