"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import { STUDIO_STYLES, type StudioStyle, studioConfig } from "@/config/studio";
import { brand } from "@/config/brand";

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
  };
  approved_asset_id?: string | null;
};

type GenResult = {
  designId: string;
  generationId: string;
  assetId: string | null;
  provider: string;
  warnings: { code: string; message: string }[];
  colors: { hex: string; filamentId: string | null; filamentName: string | null }[];
  previewUrl: string | null;
  maxColors: number;
};

type Props = {
  signedIn: boolean;
  userEmail: string | null;
};

export function StudioClient({ signedIn, userEmail }: Props) {
  const [prompt, setPrompt] = useState(
    "Make a cartoon-style keychain of my golden retriever.",
  );
  const [style, setStyle] = useState<StudioStyle>("Cartoon");
  const [maxColors, setMaxColors] = useState<number>(
    studioConfig.maxColorsDefault,
  );
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GenResult | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [approved, setApproved] = useState(false);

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

  async function onGenerate(regenerate = false) {
    setError(null);
    setApproved(false);
    if (!signedIn) {
      setError("Sign in required. Anonymous generation is disabled.");
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.set("prompt", prompt);
      form.set("style", style);
      form.set("maxColors", String(maxColors));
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
        setError(data.error ?? "Generation failed");
        return;
      }
      setResult(data as GenResult);
      await loadHistory();
    } catch {
      setError("Network error while generating.");
    } finally {
      setBusy(false);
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

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:py-14">
      <section>
        <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
          Design Studio
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Create your keychain
        </h1>
        <p className="mt-3 max-w-xl text-muted">
          Describe an idea or upload a photo. We generate manufacturable artwork
          with limited colors for {brand.name} — never raw AI images straight to
          3D.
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

        <label className="mt-8 block text-sm font-medium text-charcoal">
          Prompt
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2.5 text-sm outline-none ring-accent focus:ring-2"
            placeholder="Describe your keychain idea…"
          />
        </label>

        <div className="mt-5">
          <p className="text-sm font-medium text-charcoal">Style</p>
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
          Upload photo or logo (optional)
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="mt-2 block w-full text-sm text-muted file:mr-3 file:rounded-full file:border-0 file:bg-accent-muted file:px-4 file:py-2 file:text-sm file:font-semibold file:text-accent"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <span className="mt-1 block text-xs text-soft-gray">
            PNG, JPEG, or WebP · max {studioConfig.uploads.maxBytes / (1024 * 1024)}{" "}
            MB · orientation auto-corrected
          </span>
        </label>

        <label className="mt-5 block text-sm font-medium text-charcoal">
          Max filament colors ({maxColors})
          <input
            type="range"
            min={1}
            max={8}
            value={maxColors}
            onChange={(e) => setMaxColors(Number(e.target.value))}
            className="mt-2 w-full accent-[var(--accent)]"
          />
          <span className="text-xs text-soft-gray">
            Default {studioConfig.maxColorsDefault} (Bambu AMS). Mapped to inventory.
          </span>
        </label>

        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy || !signedIn}
            onClick={() => void onGenerate(false)}
            className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Working…" : "Generate"}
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
            {approved ? "Approved" : "Approve design"}
          </button>
          {approved && result ? (
            <a
              href={`/configure?design=${encodeURIComponent(result.designId)}`}
              className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-hover"
            >
              Configure & checkout
            </a>
          ) : null}
        </div>

        {error ? (
          <p className="mt-4 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}

        {result ? (
          <div className="mt-6 space-y-3 rounded-2xl border border-border bg-background-elevated p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
              Latest result · provider{" "}
              <span className="text-charcoal">{result.provider}</span>
              {result.provider === "dev_only_mock" ? " (DEV_ONLY)" : ""}
            </p>
            {result.previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={result.previewUrl}
                alt="Generated manufacturable artwork"
                className="max-h-64 w-full rounded-xl object-contain bg-warm-wash"
              />
            ) : null}
            <div className="flex flex-wrap gap-2">
              {result.colors.map((c) => (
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
              Your generations will appear here after you create one. Use
              Refresh to load saved designs.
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
          colors={
            result?.colors?.length
              ? result.colors.map((c) => ({ hex: c.hex }))
              : [{ hex: "#F5F5F0" }, { hex: brand.accent }]
          }
          artworkUrl={result?.previewUrl ?? null}
          nameText={
            result
              ? (prompt.match(/\bfor\s+([A-Za-z]{2,16})\b/i)?.[1] ??
                prompt.match(/\bnamed?\s+([A-Za-z]{2,16})\b/i)?.[1] ??
                undefined)
              : "MAX"
          }
        />
        <p className="mt-2 text-xs text-muted">
          Preview body uses the same subject silhouette the printer gets — not a
          round plaque.
        </p>
      </section>
    </div>
  );
}
