"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  DEFAULT_STUDIO_STYLE,
  STUDIO_STYLES,
  type StudioStyle,
  studioConfig,
} from "@/config/studio";
import {
  DEFAULT_CORNER_ROUNDNESS,
  HOLE_PLACEMENT_OPTIONS,
  SHAPE_OPTIONS,
} from "@/config/product";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import { brand } from "@/config/brand";
import {
  ColorSwatchEditor,
  type FilamentOption,
  type SwatchColor,
} from "@/components/studio/color-swatch-editor";
import { GenerationProgress } from "@/components/studio/generation-progress";
import { QualityGatePanel } from "@/components/studio/quality-gate-panel";
import {
  assessArtworkQuality,
  type QualityAssessment,
} from "@/lib/image-pipeline/quality-gate";
import {
  createStageTicker,
  type StageProgress,
} from "@/lib/studio/generation-stages";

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

type HistoryItem = {
  id: string;
  title: string | null;
  status: string;
  prompt: string | null;
  previewUrl: string | null;
  configuration?: {
    style?: string;
    colors?: { hex: string; filamentName?: string | null }[];
    warnings?: { code: string; message: string }[];
    latestAssetId?: string;
    conversion?: Record<string, unknown>;
  };
  approved_asset_id?: string | null;
};

type GenResult = {
  designId: string;
  generationId: string;
  assetId: string | null;
  provider: string;
  warnings: { code: string; message: string }[];
  colors: {
    hex: string;
    filamentId: string | null;
    filamentName: string | null;
  }[];
  previewUrl: string | null;
  maxColors: number;
  quality?: QualityAssessment | null;
  completedStages?: string[];
};

type Props = {
  signedIn: boolean;
  userEmail: string | null;
};

const PROMPT_PLACEHOLDER =
  "Upload your company logo or describe what you want…";

export function StudioClient({ signedIn, userEmail }: Props) {
  // Empty by default — never prefill an example as the real value.
  const [prompt, setPrompt] = useState("");
  const [promptFocused, setPromptFocused] = useState(false);
  const [style, setStyle] = useState<StudioStyle>(DEFAULT_STUDIO_STYLE);
  const [maxColors, setMaxColors] = useState<number>(AMS_MAX_FILAMENT_COLORS);
  const [amsCeiling, setAmsCeiling] = useState<number>(AMS_MAX_FILAMENT_COLORS);
  const [allowExtraFilaments, setAllowExtraFilaments] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploadQuality, setUploadQuality] = useState<QualityAssessment | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<StageProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GenResult | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [approved, setApproved] = useState(false);
  const [swatches, setSwatches] = useState<SwatchColor[]>([]);
  const [filaments, setFilaments] = useState<FilamentOption[]>([]);
  const [nameText, setNameText] = useState("");
  const [shape, setShape] = useState<"contour" | "shape">("contour");
  const [cornerRoundness, setCornerRoundness] = useState(
    DEFAULT_CORNER_ROUNDNESS,
  );
  const [holePlacement, setHolePlacement] = useState<
    "top" | "left" | "right" | "bottom"
  >("top");

  async function assessFile(next: File | null) {
    setUploadQuality(null);
    if (!next) return;
    try {
      const buf = await next.arrayBuffer();
      // Decode via createImageBitmap for client quality gate
      const bmp = await createImageBitmap(new Blob([buf], { type: next.type }));
      const canvas = document.createElement("canvas");
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const assessment = assessArtworkQuality({
        rgba: new Uint8Array(img.data.buffer),
        width: img.width,
        height: img.height,
        targetWidthMm: 40,
      });
      setUploadQuality(assessment);
    } catch {
      setUploadQuality(null);
    }
  }

  const loadHistory = useCallback(async () => {
    if (!signedIn) return;
    try {
      const res = await fetch("/api/studio/designs");
      if (!res.ok) return;
      const data = await res.json();
      setHistory(data.designs ?? []);
    } catch {
      /* ignore */
    }
  }, [signedIn]);

  useEffect(() => {
    void (async () => {
      try {
        const settingsRes = await fetch("/api/studio/settings");
        if (settingsRes.ok) {
          const settings = await settingsRes.json();
          const ceiling = Number(settings.maxFilamentColors) || AMS_MAX_FILAMENT_COLORS;
          setAllowExtraFilaments(Boolean(settings.allowExtraFilamentColors));
          setAmsCeiling(ceiling);
          setMaxColors((prev) => Math.min(prev, ceiling));
        }
      } catch {
        /* ignore */
      }
      try {
        const res = await fetch("/api/studio/filaments");
        if (!res.ok) return;
        const data = await res.json();
        const raw = (data.filaments ?? []) as Array<
          FilamentOption & {
            colorName?: string;
            colorHex?: string;
            color_name?: string;
            color_hex?: string;
          }
        >;
        const list: FilamentOption[] = raw.map((f) => ({
          id: f.id,
          color_name: f.color_name ?? f.colorName ?? "Color",
          color_hex: f.color_hex ?? f.colorHex ?? "#F5F5F0",
        }));
        if (list.length) setFilaments(list);
      } catch {
        /* inventory optional in local/dev */
      }
    })();
  }, []);

  useEffect(() => {
    if (!result?.colors?.length) return;
    setSwatches(
      result.colors.slice(0, amsCeiling).map((c) => ({
        hex: c.hex,
        filamentId: c.filamentId,
        filamentName: c.filamentName,
      })),
    );
  }, [result, amsCeiling]);

  async function onGenerate(regenerate = false) {
    setError(null);
    setApproved(false);
    if (!signedIn) {
      setError("Sign in required. Anonymous generation is disabled.");
      return;
    }
    const trimmedPrompt = prompt.trim();
    if (trimmedPrompt.length < 3) {
      setError(
        "Add a short prompt (at least 3 characters). The example hint is not submitted.",
      );
      return;
    }
    if (file && uploadQuality?.outcome === "reject") {
      setError(
        `Upload scored ${uploadQuality.score}/100 and was rejected. Fix the notes below, then try again.`,
      );
      return;
    }
    setBusy(true);
    const ticker = createStageTicker(setProgress);
    try {
      const form = new FormData();
      form.set("prompt", trimmedPrompt);
      form.set("style", style);
      form.set("maxColors", String(Math.min(amsCeiling, maxColors)));
      if (regenerate && result?.designId) {
        form.set("designId", result.designId);
      }
      if (file) form.set("file", file);

      const res = await fetch("/api/studio/generate", {
        method: "POST",
        body: form,
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.quality) setUploadQuality(data.quality as QualityAssessment);
        setError(data.error ?? "Generation failed");
        return;
      }
      setResult(data as GenResult);
      if ((data as GenResult).quality) {
        setUploadQuality((data as GenResult).quality ?? null);
      }
      await loadHistory();
    } catch {
      setError("Network error while generating.");
    } finally {
      ticker.stop(true);
      setBusy(false);
      // Keep final 100% briefly then clear
      setTimeout(() => setProgress(null), 1200);
    }
  }

  async function onApprove() {
    if (!result) return;
    setError(null);
    setBusy(true);
    try {
      const match = history.find((h) => h.id === result.designId);
      const assetId =
        result.assetId ??
        match?.configuration?.latestAssetId ??
        match?.approved_asset_id ??
        "00000000-0000-0000-0000-000000000000";

      const res = await fetch("/api/studio/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          designId: result.designId,
          assetId,
          palette: swatches.slice(0, amsCeiling),
          text: nameText.trim() || undefined,
          shape,
          cornerRoundness,
          holePlacement,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Approval failed");
        return;
      }
      setApproved(true);
      await loadHistory();
    } catch {
      setError("Network error while approving.");
    } finally {
      setBusy(false);
    }
  }

  const previewColors =
    swatches.length > 0
      ? swatches.map((c) => ({ hex: c.hex }))
      : result?.colors?.length
        ? result.colors.map((c) => ({ hex: c.hex }))
        : [{ hex: "#F5F5F0" }, { hex: brand.accent }];

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:py-14">
      <section>
        <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
          Design Studio
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Design your image
        </h1>
        <p className="mt-3 max-w-xl text-muted">
          Upload your company logo or describe what you want. Our AI creates a
          flat, bold, few-color illustration of{" "}
          <span className="font-medium text-charcoal">your</span> subject —
          any brand mark, mascot, pet, or idea. Iterate until you love the
          image, then we automatically convert it into a printable keychain
          (max {amsCeiling} filament colors
          {allowExtraFilaments
            ? " — extra slots enabled for AMS/manual swaps"
            : " total including backing"}
          ).
        </p>

        {!signedIn ? (
          <div className="mt-6 rounded-2xl border border-border bg-warm-wash p-4 text-sm text-charcoal">
            Sign in to generate designs.{" "}
            <a href="/login?next=/studio" className="font-semibold text-accent">
              Sign in
            </a>{" "}
            or{" "}
            <a href="/signup?next=/studio" className="font-semibold text-accent">
              create an account
            </a>
            . Anonymous generation is not allowed.
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted">Signed in as {userEmail}</p>
        )}

        <ol className="mt-6 grid gap-2 text-xs text-muted sm:grid-cols-3">
          <li className="rounded-xl border border-border bg-background-elevated px-3 py-2">
            <span className="font-semibold text-charcoal">1. Image</span>
            <br />
            Generate & regenerate
          </li>
          <li className="rounded-xl border border-border bg-background-elevated px-3 py-2">
            <span className="font-semibold text-charcoal">2. Approve</span>
            <br />
            Auto keychain conversion
          </li>
          <li className="rounded-xl border border-border bg-background-elevated px-3 py-2">
            <span className="font-semibold text-charcoal">3. Adjust</span>
            <br />
            Contour/Shape · loop · colors
          </li>
        </ol>

        <fieldset className="mt-8">
          <legend className="text-sm font-medium text-charcoal">Shape</legend>
          <p className="mt-1 text-xs text-soft-gray">
            Contour die-cuts around your artwork. Shape uses a rounded plate
            with a live corner slider. Preview updates immediately — no upload
            required.
          </p>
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

        {shape === "shape" ? (
          <label className="mt-4 block text-sm font-medium text-charcoal">
            Corner roundness ({Math.round(cornerRoundness * 100)}%)
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(cornerRoundness * 100)}
              onChange={(e) => setCornerRoundness(Number(e.target.value) / 100)}
              className="mt-2 w-full accent-[var(--accent)]"
            />
            <span className="text-xs text-soft-gray">
              0 = square · 100 = pill (or circle when the plate is square).
            </span>
          </label>
        ) : null}

        <fieldset className="mt-4">
          <legend className="text-sm font-medium text-charcoal">
            Loop side
          </legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {HOLE_PLACEMENT_OPTIONS.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => setHolePlacement(h.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  holePlacement === h.id
                    ? "bg-accent text-white"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                {h.label}
              </button>
            ))}
          </div>
        </fieldset>

        <label className="mt-8 block text-sm font-medium text-charcoal">
          Prompt
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onFocus={() => setPromptFocused(true)}
            onBlur={() => setPromptFocused(false)}
            rows={3}
            className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2.5 text-sm outline-none ring-accent focus:ring-2"
            placeholder={promptFocused ? "" : PROMPT_PLACEHOLDER}
          />
          <span className="mt-1 block text-xs text-soft-gray">
            With a logo upload, we restyle that mark faithfully. Prompts are
            wrapped for flat, bold, ≤{amsCeiling}-color,
            clean-silhouette art that converts well. The hint above is not a
            real prompt — type your own before generating.
            {allowExtraFilaments ? (
              <> Extra filament colours are enabled for this shop.</>
            ) : null}
          </span>
        </label>

        <div className="mt-5">
          <p className="text-sm font-medium text-charcoal">Style</p>
          <p className="mt-1 text-xs text-soft-gray">
            Professional print presets for keychain production. Every option
            stays flat, solid-color, and die-cut friendly. Want a cartoonier
            look? Say so in your prompt — we honor that within print rules.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {STUDIO_STYLES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStyle(s)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  style === s
                    ? "bg-accent text-white"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <label className="mt-5 block text-sm font-medium text-charcoal">
          Upload company logo or artwork (optional)
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="mt-2 block w-full text-sm text-muted file:mr-3 file:rounded-full file:border-0 file:bg-accent-muted file:px-4 file:py-2 file:text-sm file:font-semibold file:text-accent"
            onChange={(e) => {
              const next = e.target.files?.[0] ?? null;
              setFile(next);
              void assessFile(next);
            }}
          />
          <span className="mt-1 block text-xs text-soft-gray">
            We score every upload for print readiness (accept / warn / reject).
            AI restyles your mark into flat printable art — same subject. PNG,
            JPEG, or WebP · max {studioConfig.uploads.maxBytes / (1024 * 1024)}{" "}
            MB
          </span>
        </label>
        <QualityGatePanel assessment={uploadQuality} />

        <label className="mt-5 block text-sm font-medium text-charcoal">
          Color budget ({maxColors}/{amsCeiling} filament slots)
          <input
            type="range"
            min={1}
            max={amsCeiling}
            value={maxColors}
            onChange={(e) =>
              setMaxColors(Math.min(amsCeiling, Number(e.target.value)))
            }
            className="mt-2 w-full accent-[var(--accent)]"
          />
          <span className="text-xs text-soft-gray">
            Limit {amsCeiling} total — base/backing, artwork, and text share
            these slots
            {allowExtraFilaments
              ? " (extra filaments enabled for AMS/manual swaps)."
              : "."}
          </span>
        </label>

        {busy || progress ? (
          <GenerationProgress progress={progress} className="mt-6" />
        ) : null}

        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={
              busy ||
              !signedIn ||
              (Boolean(file) && uploadQuality?.outcome === "reject")
            }
            onClick={() => void onGenerate(false)}
            className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Working…" : "Generate image"}
          </button>
          <button
            type="button"
            disabled={busy || !signedIn || !result}
            onClick={() => void onGenerate(true)}
            className="rounded-full border border-border bg-background-elevated px-5 py-2.5 text-sm font-semibold text-charcoal disabled:opacity-50"
          >
            Regenerate
          </button>
          <button
            type="button"
            disabled={busy || !result || approved}
            onClick={() => void onApprove()}
            className="rounded-full border border-accent px-5 py-2.5 text-sm font-semibold text-accent disabled:opacity-50"
          >
            {approved ? "Approved — converting" : "Approve image"}
          </button>
          {approved && result ? (
            <a
              href={`/configure?design=${encodeURIComponent(result.designId)}&shape=${encodeURIComponent(shape)}&roundness=${encodeURIComponent(String(cornerRoundness))}&loop=${encodeURIComponent(holePlacement)}`}
              className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-hover"
            >
              Adjust & checkout
            </a>
          ) : null}
        </div>

        {error ? (
          <p className="mt-4 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}

        {result ? (
          <div className="mt-6 space-y-4 rounded-2xl border border-border bg-background-elevated p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
              Latest image · provider{" "}
              <span className="text-charcoal">{result.provider}</span>
              {result.provider === "dev_only_mock" ? " (DEV_ONLY)" : ""}
            </p>
            {result.previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={result.previewUrl}
                alt="Generated keychain illustration"
                className="max-h-64 w-full rounded-xl object-contain bg-warm-wash"
              />
            ) : null}

            <label className="block text-sm font-medium text-charcoal">
              Optional name on keychain
              <input
                value={nameText}
                onChange={(e) => setNameText(e.target.value.slice(0, 16))}
                maxLength={16}
                placeholder="e.g. MAX"
                className="mt-2 w-full rounded-xl border border-border px-3 py-2 text-sm"
              />
            </label>

            {filaments.length > 0 ? (
              <ColorSwatchEditor
                colors={swatches}
                filaments={filaments}
                onChange={setSwatches}
                maxColors={amsCeiling}
              />
            ) : (
              <div className="flex flex-wrap gap-2">
                {result.colors.slice(0, amsCeiling).map((c) => (
                  <span
                    key={c.hex + (c.filamentId ?? "")}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-1 text-xs"
                  >
                    <span
                      className="h-3 w-3 rounded-full border border-black/10"
                      style={{ background: c.hex }}
                    />
                    {c.filamentName ?? c.hex}
                  </span>
                ))}
              </div>
            )}

            {result.warnings.length ? (
              <ul className="space-y-1 text-xs text-amber-800">
                {result.warnings.map((w) => (
                  <li key={w.code + w.message}>⚠ {w.message}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">No manufacturability warnings.</p>
            )}
          </div>
        ) : null}

        <div className="mt-10">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-charcoal">
              Design history
            </h2>
            <button
              type="button"
              disabled={!signedIn || busy}
              onClick={() => void loadHistory()}
              className="text-xs font-semibold text-accent disabled:opacity-50"
            >
              Refresh
            </button>
          </div>
          {history.length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              Your generations will appear here after you create one.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {history.map((item) => (
                <li
                  key={item.id}
                  className="flex gap-3 rounded-xl border border-border bg-background-elevated p-3"
                >
                  {item.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.previewUrl}
                      alt=""
                      className="h-14 w-14 rounded-lg object-cover bg-warm-wash"
                    />
                  ) : (
                    <div className="h-14 w-14 rounded-lg bg-warm-wash" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-charcoal">
                      {item.title ?? item.prompt ?? "Untitled"}
                    </p>
                    <p className="text-xs text-muted">
                      {item.status}
                      {item.configuration?.style
                        ? ` · ${item.configuration.style}`
                        : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="lg:sticky lg:top-24 lg:self-start">
        <KeychainPreview
          colors={previewColors}
          artworkUrl={result?.previewUrl ?? null}
          nameText={nameText || undefined}
          shape={shape}
          cornerRoundness={cornerRoundness}
          holePlacement={holePlacement}
          controlled
        />
        <p className="mt-2 text-xs text-muted">
          Live preview: Contour/Shape, loop side, and swatch colors update
          immediately (interim texture remap — final mesh/3MF uses manufacturing
          conversion). Max {amsCeiling} filament colors. Same Shape controls are
          also on{" "}
          <a href="/configure" className="font-semibold text-accent">
            Configure
          </a>{" "}
          at checkout.
        </p>
      </section>
    </div>
  );
}
