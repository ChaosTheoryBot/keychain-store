"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_STUDIO_STYLE } from "@/config/studio";
import { snapHexToInventory } from "@/config/filament-inventory";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { StoreNozzleLock } from "@/components/store/store-nozzle-lock";
import { NFC_SURCHARGE_CENTS, formatUsd } from "@/config/pricing-2d";
import { studioNfcLinkIssue } from "@/lib/studio/nfc";
import { DEFAULT_EDITOR_SETTINGS } from "@/lib/studio/editor-settings";
import { GenerationProgress } from "@/components/studio/generation-progress";
import { LogoColorPreview } from "@/components/studio/logo-color-preview";
import {
  analyzeLogoElements,
  designExceedsColorLimit,
  recolorLogoElement,
  uniqueDesignColors,
  type LogoColorAnalysis,
} from "@/lib/studio/logo-colors";
import {
  pushLogoColorHistory,
  snapshotLogoColors,
  undoLogoColorHistory,
  type LogoColorSnapshot,
} from "@/lib/studio/logo-color-history";
import { flattenLogoOntoContrast } from "@/lib/studio/logo-visibility";
import { simplifyUploadedLogoIfNeeded } from "@/lib/image-pipeline/flatten-logo";
import {
  createStageTicker,
  type StageProgress,
} from "@/lib/studio/generation-stages";
import { resolveConfirmAssetId } from "@/lib/studio/confirm-asset";
import {
  CUSTOMER_LOOP_SIDE_OPTIONS,
  CUSTOMER_SHAPE_OPTIONS,
  DEFAULT_CUSTOMER_LOOP_SIDE,
  customerShapeToEditor,
  hasLogoOrWords,
  studioLogoKey,
  studioDesignInputsChanged,
  type CustomerLoopSide,
  type CustomerShape,
  type GeneratedStudioInputs,
} from "@/lib/studio/customer-flow";
import { readStudioJson } from "@/lib/studio/read-json";

type HistoryItem = {
  id: string;
  title: string | null;
  status: string;
  prompt: string | null;
  previewUrl: string | null;
  configuration?: {
    style?: string;
    mode?: string;
    latestAssetId?: string;
  };
  approved_asset_id?: string | null;
};

type FilamentOption = {
  id: string;
  colorName: string;
  colorHex: string;
};

type GenResult = {
  designId: string;
  generationId: string;
  assetId: string | null;
  provider: string;
  warnings: { code: string; message: string }[];
  previewUrl: string | null;
};

type Props = {
  signedIn: boolean;
  userEmail: string | null;
};

type Step = "settings" | "result";

const FALLBACK_COLORS: FilamentOption[] = DEFAULT_FILAMENT_INVENTORY.map(
  (sku) => ({
    id: sku.id,
    colorName: sku.colorName,
    colorHex: sku.colorHex,
  }),
);

export function StudioClient({ signedIn, userEmail }: Props) {
  const [step, setStep] = useState<Step>("settings");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const [words, setWords] = useState("");
  const [shape, setShape] = useState<CustomerShape>("contour");
  const [loopSide, setLoopSide] = useState<CustomerLoopSide>(
    DEFAULT_CUSTOMER_LOOP_SIDE,
  );
  const [filaments, setFilaments] = useState<FilamentOption[]>(FALLBACK_COLORS);
  const [backgroundColor, setBackgroundColor] = useState("#1A1A1A");
  const [wordColor, setWordColor] = useState("#F5F5F0");
  const [borderEnabled, setBorderEnabled] = useState(false);
  const [borderColor, setBorderColor] = useState("#F5F5F0");
  const [nfcEnabled, setNfcEnabled] = useState(false);
  const [nfcUrl, setNfcUrl] = useState("");
  const [logoRgba, setLogoRgba] = useState<Uint8Array | null>(null);
  const [logoAnalysis, setLogoAnalysis] = useState<LogoColorAnalysis | null>(
    null,
  );
  const [logoAnalyzing, setLogoAnalyzing] = useState(false);
  const [logoSimplified, setLogoSimplified] = useState(false);
  const [logoRevision, setLogoRevision] = useState(0);
  const [logoColorHistory, setLogoColorHistory] = useState<LogoColorSnapshot[]>(
    [],
  );
  const logoColorHistoryRef = useRef<LogoColorSnapshot[]>([]);
  const [changes, setChanges] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<StageProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GenResult | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [generatedInputs, setGeneratedInputs] =
    useState<GeneratedStudioInputs | null>(null);

  function clearLogo() {
    setLogoFile(null);
    setLogoRgba(null);
    setLogoAnalysis(null);
    setLogoSimplified(false);
    setLogoRevision(0);
    logoColorHistoryRef.current = [];
    setLogoColorHistory([]);
    setConfirmed(false);
    if (logoInputRef.current) logoInputRef.current.value = "";
  }

  const loadHistory = useCallback(async () => {
    if (!signedIn) return;
    try {
      const res = await fetch("/api/studio/designs");
      if (!res.ok) return;
      const data = await readStudioJson(res);
      setHistory((data.designs as HistoryItem[] | undefined) ?? []);
    } catch {
      /* ignore */
    }
  }, [signedIn]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  async function deleteHistoryDesign(item: HistoryItem) {
    const name = item.title ?? item.prompt ?? "this design";
    const ok = window.confirm(
      `Delete ${name}? This cannot be undone. If an order still needs this artwork, that order copy stays.`,
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/studio/designs/${item.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const data = await readStudioJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string" ? data.error : "Could not delete design",
        );
        return;
      }
      setHistory((current) => current.filter((row) => row.id !== item.id));
    } catch {
      setError("Could not delete design");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/studio/filaments");
        if (!res.ok) return;
        const data = await readStudioJson(res);
        const list = (data.filaments as FilamentOption[] | undefined) ?? [];
        if (list.length === 0) return;
        setFilaments(list);
        setBackgroundColor((current) =>
          list.some((f) => f.colorHex.toUpperCase() === current.toUpperCase())
            ? current
            : list[0]!.colorHex,
        );
        setWordColor((current) =>
          list.some((f) => f.colorHex.toUpperCase() === current.toUpperCase())
            ? current
            : (list[1] ?? list[0]!).colorHex,
        );
      } catch {
        /* keep fallback store colors */
      }
    })();
  }, []);

  useEffect(() => {
    if (!logoFile) {
      setLogoRgba(null);
      setLogoAnalysis(null);
      setLogoSimplified(false);
      setLogoAnalyzing(false);
      logoColorHistoryRef.current = [];
      setLogoColorHistory([]);
      return;
    }
    let cancelled = false;
    setLogoAnalyzing(true);
    logoColorHistoryRef.current = [];
    setLogoColorHistory([]);
    void decodeLogoFile(logoFile)
      .then((decoded) => {
        if (cancelled) return;
        const prepared = simplifyUploadedLogoIfNeeded(
          decoded.rgba,
          decoded.width,
          decoded.height,
        );
        setLogoRgba(prepared.rgba);
        setLogoSimplified(prepared.simplified);
        setLogoAnalysis(
          analyzeLogoElements(prepared.rgba, decoded.width, decoded.height),
        );
      })
      .catch(() => {
        if (cancelled) return;
        setLogoRgba(null);
        setLogoAnalysis(null);
        setLogoSimplified(false);
        setError("Could not read that logo. Try a PNG, JPEG, or WebP file.");
      })
      .finally(() => {
        if (!cancelled) setLogoAnalyzing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [logoFile]);

  function onRecolorLogo(elementId: number, hex: string) {
    if (!logoRgba || !logoAnalysis) return;
    const current = logoAnalysis.elements.find(
      (element) => element.id === elementId,
    );
    if (current && current.hex.toUpperCase() === hex.toUpperCase()) return;
    const next = recolorLogoElement(
      logoRgba,
      logoAnalysis.labels,
      elementId,
      hex,
    );
    const nextHistory = pushLogoColorHistory(
      logoColorHistoryRef.current,
      snapshotLogoColors(logoRgba, logoAnalysis),
    );
    logoColorHistoryRef.current = nextHistory;
    setLogoColorHistory(nextHistory);
    setLogoRgba(next);
    setLogoAnalysis(
      analyzeLogoElements(next, logoAnalysis.width, logoAnalysis.height),
    );
    setLogoRevision((value) => value + 1);
    setConfirmed(false);
  }

  function onUndoLogoColor() {
    const { restored, history: nextHistory } = undoLogoColorHistory(
      logoColorHistoryRef.current,
    );
    if (!restored) return;
    logoColorHistoryRef.current = nextHistory;
    setLogoColorHistory(nextHistory);
    setLogoRgba(restored.rgba);
    setLogoAnalysis(restored.analysis);
    setLogoRevision((value) => value + 1);
    setConfirmed(false);
  }

  async function createDesign(regenerate = false): Promise<GenResult | null> {
    if (!signedIn) {
      setError("Sign in required. Anonymous generation is disabled.");
      return null;
    }
    if (!hasLogoOrWords(Boolean(logoFile), words)) {
      setError("Add a logo, words, or both before generating.");
      return null;
    }
    if (words.trim().length > 48) {
      setError("Words must be 48 characters or fewer.");
      return null;
    }
    if (logoFile && (logoAnalyzing || !logoAnalysis)) {
      setError("Wait for the logo colors to finish loading.");
      return null;
    }
    if (overColorLimit) {
      setError(
        "This design uses more than 4 colors. Click each logo element and change it to a store color until the whole design uses at most 4 colors.",
      );
      return null;
    }
    const nfcIssue = studioNfcLinkIssue(nfcEnabled, nfcUrl);
    if (nfcIssue) {
      setError(nfcIssue.message);
      return null;
    }

    const generatedLogoKey = currentLogoKey;
    const generatedWords = words.trim();
    const generatedSettings = {
      logoKey: generatedLogoKey,
      words: generatedWords,
      shape,
      loopSide,
      backgroundColor,
      wordColor,
      borderEnabled,
      borderColor,
    };

    const form = new FormData();
    form.set("style", DEFAULT_STUDIO_STYLE);
    form.set("shape", shape);
    form.set("words", words.trim());
    form.set("backgroundColor", backgroundColor);
    form.set("loopSide", loopSide);
    form.set("borderEnabled", borderEnabled ? "1" : "0");
    if (borderEnabled) form.set("borderColor", borderColor);
    form.set("nfcEnabled", nfcEnabled ? "1" : "0");
    if (nfcEnabled) form.set("nfcUrl", nfcUrl.trim());
    if (words.trim()) form.set("wordColor", wordColor);
    if (regenerate && changes.trim()) form.set("changes", changes.trim());
    if (regenerate && result?.designId) form.set("designId", result.designId);
    if (logoFile && logoRgba && logoAnalysis) {
      form.set(
        "file",
        await rgbaToPngFile(
          logoRgba,
          logoAnalysis.width,
          logoAnalysis.height,
          logoFile.name,
        ),
      );
    } else if (logoFile) {
      form.set("file", logoFile);
    }

    const res = await fetch("/api/studio/generate", {
      method: "POST",
      body: form,
    });
    const data = await readStudioJson(res);
    if (!res.ok) {
      setError(
        typeof data.error === "string" ? data.error : "Generation failed",
      );
      return null;
    }
    const next = data as unknown as GenResult;
    setResult(next);
    setGeneratedInputs(generatedSettings);
    setStep("result");
    requestAnimationFrame(() => {
      if (window.matchMedia("(min-width: 1024px)").matches) {
        window.scrollTo({ top: 0, behavior: "auto" });
        return;
      }
      resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    await loadHistory();
    return next;
  }

  async function onGenerate(regenerate = false) {
    setError(null);
    setConfirmed(false);
    setBusy(true);
    const ticker = createStageTicker(setProgress);
    try {
      await createDesign(regenerate);
    } catch {
      setError("Generation could not reach the server. Try again.");
    } finally {
      ticker.stop(true);
      setBusy(false);
      setTimeout(() => setProgress(null), 1200);
    }
  }

  async function onConfirm() {
    if (!signedIn) {
      setError("Sign in required to confirm a design.");
      return;
    }
    if (!result) return;
    if (overColorLimit) {
      setError(
        "This design uses more than 4 colors. Change the colors until the whole design uses at most 4 store colors.",
      );
      return;
    }
    const nfcIssue = studioNfcLinkIssue(nfcEnabled, nfcUrl);
    if (nfcIssue) {
      setError(nfcIssue.message);
      return;
    }

    setError(null);
    setBusy(true);
    try {
      const match = history.find((h) => h.id === result.designId);
      const assetId = resolveConfirmAssetId({
        resultAssetId: result.assetId,
        latestAssetId: match?.configuration?.latestAssetId,
        approvedAssetId: match?.approved_asset_id,
      });

      const editor = customerShapeToEditor(shape);
      const body: Record<string, unknown> = {
        designId: result.designId,
        shape: editor.plateShape,
        cornerRoundness: editor.cornerRoundness,
        holePlacement: loopSide,
        sizeMm: DEFAULT_EDITOR_SETTINGS.sizeMm,
        contourThicknessMm: DEFAULT_EDITOR_SETTINGS.contourThicknessMm,
        smoothness: DEFAULT_EDITOR_SETTINGS.smoothness,
        backingColor: backgroundColor,
        borderEnabled,
        borderColor: borderEnabled ? borderColor : undefined,
        nfcEnabled,
        nfcUrl: nfcEnabled ? nfcUrl.trim() : null,
        loopDiameterMm: DEFAULT_EDITOR_SETTINGS.loopDiameterMm,
        bridgeThicknessMm: DEFAULT_EDITOR_SETTINGS.bridgeThicknessMm,
        shapeStyle: editor.shapeStyle,
      };
      if (assetId) body.assetId = assetId;

      const res = await fetch("/api/studio/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await readStudioJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string" ? data.error : "Could not save design",
        );
        return;
      }
      if (typeof data.previewUrl === "string") {
        setResult((prev) =>
          prev ? { ...prev, previewUrl: data.previewUrl as string } : prev,
        );
      }
      setConfirmed(true);
      await loadHistory();
      try {
        await fetch("/api/studio/confirm-order-hook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ designId: result.designId }),
        });
      } catch {
        /* optional */
      }
    } catch {
      setError("Network error while saving design.");
    } finally {
      setBusy(false);
    }
  }

  const editor = customerShapeToEditor(shape);
  const currentLogoKey = logoFile
    ? `${studioLogoKey(logoFile)}:${logoRevision}`
    : "";
  const logoHexes =
    logoAnalysis?.elements.map((element) =>
      snapHexToInventory(element.hex, filaments),
    ) ?? [];
  const designColors = uniqueDesignColors({
    backgroundHex: snapHexToInventory(backgroundColor, filaments),
    wordHex: words.trim()
      ? snapHexToInventory(wordColor, filaments)
      : null,
    borderHex: borderEnabled
      ? snapHexToInventory(borderColor, filaments)
      : null,
    logoHexes,
  });
  const overColorLimit = designExceedsColorLimit(designColors);
  const logoReady = !logoFile || (Boolean(logoAnalysis) && !logoAnalyzing);
  const nfcIssue = studioNfcLinkIssue(nfcEnabled, nfcUrl);
  const nfcReady = nfcIssue == null;
  const canGenerate =
    hasLogoOrWords(Boolean(logoFile), words) &&
    logoReady &&
    !overColorLimit &&
    nfcReady;
  const inputsChanged = studioDesignInputsChanged(generatedInputs, {
    logoKey: currentLogoKey,
    words,
    shape,
    loopSide,
    backgroundColor,
    wordColor,
    borderEnabled,
    borderColor,
  });
  const canGenerateAgain = step === "result" && inputsChanged;
  const canConfirm =
    signedIn &&
    !busy &&
    !confirmed &&
    result != null &&
    !overColorLimit &&
    nfcReady;
  const configureHref = result
    ? `/configure?design=${encodeURIComponent(result.designId)}&shape=${encodeURIComponent(editor.plateShape)}&roundness=${encodeURIComponent(String(editor.cornerRoundness))}&loop=${encodeURIComponent(loopSide)}`
    : "/configure";

  return (
    <div className="mx-auto grid max-w-6xl gap-6 overflow-x-clip px-4 py-6 pb-40 sm:gap-8 sm:px-6 sm:py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10 lg:py-14 lg:pb-14">
      <section className="min-w-0">
        <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
          Design Studio
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Design your keychain
        </h1>
        <StoreNozzleLock className="mt-3" />
        <p className="mt-3 max-w-xl text-sm text-muted sm:text-base">
          Add a logo, words, or both, then choose shape, loop, and store colors.
          Those settings are the instructions for the AI. After the image is
          generated, you can ask for changes.
        </p>

        <p className="mt-3 text-sm text-muted">Signed in as {userEmail}</p>

        <div className="mt-6 space-y-5 sm:mt-8 sm:space-y-6">
          <div className="block text-sm font-medium text-charcoal">
            <label className="block">
              Logo
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/*"
                className="mt-2 block min-h-12 w-full text-sm text-charcoal file:mr-3 file:min-h-12 file:rounded-full file:border-0 file:bg-accent file:px-4 file:py-3 file:text-sm file:font-semibold file:text-accent-foreground"
                onChange={(e) => {
                  setLogoFile(e.target.files?.[0] ?? null);
                  setLogoRevision(0);
                  logoColorHistoryRef.current = [];
                  setLogoColorHistory([]);
                  setConfirmed(false);
                }}
              />
            </label>
            <span className="mt-1 block text-xs font-normal text-muted">
              Choose a file or photo. A logo is enough on its own, or you can
              add words instead.
            </span>
            {logoFile ? (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <span className="text-xs font-normal text-charcoal">
                  Selected: {logoFile.name}
                </span>
                <button
                  type="button"
                  onClick={clearLogo}
                  className="min-h-12 rounded-full border border-border px-4 py-3 text-sm font-semibold text-charcoal"
                >
                  Remove logo
                </button>
              </div>
            ) : null}
            {logoAnalyzing ? (
              <p className="mt-2 text-xs font-normal text-muted">
                Reading logo colors…
              </p>
            ) : null}
            {logoSimplified ? (
              <p className="mt-2 text-sm font-normal text-charcoal" role="status">
                This upload was simplified into solid colors so it can be used
                as a logo. The words and graphic are kept. You can still click
                each element to change its color.
              </p>
            ) : null}
            {logoAnalysis && logoAnalysis.detectedCount > 4 ? (
              <p className="status-warn mt-2 text-sm font-normal" role="status">
                This logo has more than 4 colors. Click each logo element and
                change it to a store color until the whole design uses at most 4
                colors.
              </p>
            ) : null}
            {logoRgba && logoAnalysis && logoAnalysis.elements.length > 0 ? (
              <LogoColorPreview
                rgba={flattenLogoOntoContrast(
                  logoRgba,
                  logoAnalysis.width,
                  logoAnalysis.height,
                )}
                width={logoAnalysis.width}
                height={logoAnalysis.height}
                labels={logoAnalysis.labels}
                elements={logoAnalysis.elements}
                inventory={filaments}
                canUndo={logoColorHistory.length > 0}
                onRecolor={onRecolorLogo}
                onUndo={onUndoLogoColor}
              />
            ) : null}
          </div>

          <label className="block text-sm font-medium text-charcoal">
            Words
            <input
              type="text"
              value={words}
              maxLength={48}
              onChange={(e) => {
                setWords(e.target.value);
                setConfirmed(false);
              }}
              className="mt-2 min-h-12 w-full rounded-xl border border-border bg-background-elevated px-3 py-3 text-base outline-none ring-accent focus:ring-2"
              placeholder="Add words if you want them on the keychain"
            />
          </label>

          <fieldset>
            <legend className="text-sm font-medium text-charcoal">Shape</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {CUSTOMER_SHAPE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => {
                    setShape(option.id);
                    setConfirmed(false);
                  }}
                  className={`min-h-12 w-full rounded-full px-3 py-3 text-sm font-semibold ${
                    shape === option.id
                      ? "bg-accent text-accent-foreground"
                      : "border border-border bg-background-elevated text-charcoal"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="text-sm font-medium text-charcoal">Loop side</legend>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CUSTOMER_LOOP_SIDE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => {
                    setLoopSide(option.id);
                    setConfirmed(false);
                  }}
                  className={`min-h-12 w-full rounded-full px-3 py-3 text-sm font-semibold ${
                    loopSide === option.id
                      ? "bg-accent text-accent-foreground"
                      : "border border-border bg-background-elevated text-charcoal"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="text-sm font-medium text-charcoal">
              Background color
            </legend>
            <p className="mt-1 text-xs text-muted">
              Only store colors can be used. The whole design may use at most 4
              colors.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              {filaments.map((filament) => (
                <button
                  key={`bg-${filament.id}`}
                  type="button"
                  onClick={() => {
                    setBackgroundColor(filament.colorHex);
                    setConfirmed(false);
                  }}
                  className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-full border px-3 py-2 text-sm sm:w-auto sm:justify-start ${
                    backgroundColor.toUpperCase() ===
                    filament.colorHex.toUpperCase()
                      ? "border-accent bg-warm-wash font-semibold text-charcoal"
                      : "border-border bg-background-elevated text-charcoal"
                  }`}
                >
                  <span
                    className="h-5 w-5 rounded-full border border-border"
                    style={{ background: filament.colorHex }}
                  />
                  {filament.colorName}
                </button>
              ))}
            </div>
          </fieldset>

          {words.trim() ? (
            <fieldset>
              <legend className="text-sm font-medium text-charcoal">
                Word color
              </legend>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                {filaments.map((filament) => (
                  <button
                    key={`word-${filament.id}`}
                    type="button"
                    onClick={() => {
                      setWordColor(filament.colorHex);
                      setConfirmed(false);
                    }}
                    className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-full border px-3 py-2 text-sm sm:w-auto sm:justify-start ${
                      wordColor.toUpperCase() === filament.colorHex.toUpperCase()
                        ? "border-accent bg-warm-wash font-semibold text-charcoal"
                        : "border-border bg-background-elevated text-charcoal"
                    }`}
                  >
                    <span
                      className="h-5 w-5 rounded-full border border-border"
                      style={{ background: filament.colorHex }}
                    />
                    {filament.colorName}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}

          <fieldset>
            <legend className="text-sm font-medium text-charcoal">Border</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setBorderEnabled(false);
                  setConfirmed(false);
                }}
                className={`min-h-12 min-w-24 rounded-full px-5 py-3 text-sm font-semibold ${
                  !borderEnabled
                    ? "bg-accent text-accent-foreground"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  setBorderEnabled(true);
                  setConfirmed(false);
                }}
                className={`min-h-12 min-w-24 rounded-full px-5 py-3 text-sm font-semibold ${
                  borderEnabled
                    ? "bg-accent text-accent-foreground"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                Yes
              </button>
            </div>
            {borderEnabled ? (
              <div className="mt-3">
                <p className="text-xs text-muted">
                  Choose a store color for the border.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                  {filaments.map((filament) => (
                    <button
                      key={`border-${filament.id}`}
                      type="button"
                      onClick={() => {
                        setBorderColor(filament.colorHex);
                        setConfirmed(false);
                      }}
                      className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-full border px-3 py-2 text-sm sm:w-auto sm:justify-start ${
                        borderColor.toUpperCase() ===
                        filament.colorHex.toUpperCase()
                          ? "border-accent bg-warm-wash font-semibold text-charcoal"
                          : "border-border bg-background-elevated text-charcoal"
                      }`}
                    >
                      <span
                        className="h-5 w-5 rounded-full border border-border"
                        style={{ background: filament.colorHex }}
                      />
                      {filament.colorName}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </fieldset>

          <fieldset>
            <legend className="text-sm font-medium text-charcoal">NFC tag</legend>
            <p className="mt-1 text-xs text-muted">
              Add a thin NFC sticker so the keychain can open a web address you
              choose. Existing checkout price: +{formatUsd(NFC_SURCHARGE_CENTS)}{" "}
              each.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setNfcEnabled(false);
                  setConfirmed(false);
                }}
                className={`min-h-12 rounded-full px-5 py-3 text-sm font-semibold ${
                  !nfcEnabled
                    ? "bg-accent text-accent-foreground"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  setNfcEnabled(true);
                  setConfirmed(false);
                }}
                className={`min-h-12 rounded-full px-5 py-3 text-sm font-semibold ${
                  nfcEnabled
                    ? "bg-accent text-accent-foreground"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                Yes
              </button>
            </div>
            {nfcEnabled ? (
              <label className="mt-3 block text-sm font-medium text-charcoal">
                NFC link
                <input
                  type="url"
                  inputMode="url"
                  value={nfcUrl}
                  onChange={(e) => {
                    setNfcUrl(e.target.value);
                    setConfirmed(false);
                  }}
                  placeholder="https://yoursite.com"
                  className="mt-2 w-full rounded-xl border border-border bg-background-elevated px-3 py-2.5 text-sm outline-none ring-accent focus:ring-2"
                  aria-required="true"
                />
                <span className="mt-1 block text-xs font-normal text-muted">
                  Required. Enter the web address this tag should open.
                </span>
              </label>
            ) : null}
          </fieldset>

          <p className="text-xs text-muted">
            Design colors: {designColors.length} of 4
          </p>
          {overColorLimit ? (
            <p className="text-sm status-warn" role="status">
              This design uses more than 4 colors. Change the logo, border,
              background, or word colors until it uses at most 4 store colors.
            </p>
          ) : null}
        </div>

        {progress ? <GenerationProgress progress={progress} /> : null}

        {result && step === "result" ? (
          <div
            ref={resultRef}
            className="mt-6 space-y-3 rounded-2xl border border-border bg-background-elevated p-4 lg:hidden"
          >
            <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
              AI generation
            </p>
            {result.previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={result.previewUrl}
                alt="AI generated design"
                className="max-h-64 w-full rounded-xl bg-warm-wash object-contain"
              />
            ) : null}
            {result.warnings?.length ? (
              <ul className="space-y-1 text-xs status-warn">
                {result.warnings.map((w) => (
                  <li key={w.code + w.message}>⚠ {w.message}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">Ready to confirm for printing.</p>
            )}
          </div>
        ) : null}

        {step === "result" ? (
          <label className="mt-8 block text-sm font-medium text-charcoal">
            Any changes?
            <textarea
              value={changes}
              onChange={(e) => setChanges(e.target.value)}
              rows={3}
              className="mt-2 min-h-24 w-full resize-none rounded-xl border border-border bg-background-elevated px-3 py-3 text-base outline-none ring-accent focus:ring-2"
              placeholder="Describe any changes you want…"
            />
          </label>
        ) : null}

        <div className="sticky bottom-0 z-30 -mx-4 mt-8 border-t border-border bg-background/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {step === "settings" ? (
            <button
              type="button"
              disabled={busy || !signedIn || !canGenerate}
              onClick={() => void onGenerate(false)}
              className="min-h-12 w-full rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover disabled:opacity-50 sm:w-auto"
            >
              {busy ? "Working…" : "Generate image"}
            </button>
          ) : null}
          {step === "settings" && !hasLogoOrWords(Boolean(logoFile), words) ? (
            <p className="self-center text-sm text-muted">
              Add a logo, words, or both to generate.
            </p>
          ) : null}
          {nfcIssue ? (
            <p className="self-center text-sm status-warn" role="status">
              {nfcIssue.message}
            </p>
          ) : null}
          {canGenerateAgain ? (
            <button
              type="button"
              disabled={busy || !signedIn || !canGenerate}
              onClick={() => void onGenerate(false)}
              className="min-h-12 w-full rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover disabled:opacity-50 sm:w-auto"
            >
              {busy ? "Working…" : "Generate again"}
            </button>
          ) : null}
          {canGenerateAgain && !hasLogoOrWords(Boolean(logoFile), words) ? (
            <p className="self-center text-sm text-muted">
              Add a logo, words, or both to generate.
            </p>
          ) : null}
          {step === "result" ? (
            <>
              <button
                type="button"
                disabled={
                  busy || !signedIn || !canGenerate || changes.trim().length < 3
                }
                onClick={() => void onGenerate(true)}
                className="min-h-12 w-full rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground disabled:opacity-50 sm:w-auto"
              >
                {busy ? "Working…" : "Generate changes"}
              </button>
              <button
                type="button"
                disabled={!canConfirm}
                onClick={() => void onConfirm()}
                className="min-h-12 w-full rounded-full border border-accent px-5 py-3 text-sm font-semibold text-accent disabled:opacity-50 sm:w-auto"
              >
                {confirmed ? "Saved to My Designs" : "Confirm design"}
              </button>
            </>
          ) : null}
          {confirmed && result ? (
            <a
              href={configureHref}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover sm:w-auto"
            >
              Continue to order
            </a>
          ) : null}
          </div>
        </div>

        {error ? (
          <p className="mt-4 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}

        <a
          href="/designs"
          className="mt-4 inline-flex min-h-12 items-center text-sm font-semibold text-accent"
        >
          My Designs
        </a>

        <div className="mt-8 sm:mt-10">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-charcoal">
              Recent designs
            </h2>
            <button
              type="button"
              disabled={!signedIn || busy}
              onClick={() => void loadHistory()}
              className="inline-flex min-h-12 items-center px-3 text-sm font-semibold text-accent disabled:opacity-50"
            >
              Refresh
            </button>
          </div>
          {history.length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              Confirmed designs also appear under{" "}
              <a
                href="/designs"
                className="inline-flex min-h-12 items-center font-semibold text-accent"
              >
                My Designs
              </a>
              .
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {history.slice(0, 8).map((item) => (
                <li
                  key={item.id}
                  className="flex gap-3 rounded-xl border border-border bg-background-elevated p-3"
                >
                  {item.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.previewUrl}
                      alt=""
                      className="h-14 w-14 rounded-lg bg-warm-wash object-cover"
                    />
                  ) : (
                    <div className="h-14 w-14 rounded-lg bg-warm-wash" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-charcoal">
                      {item.title ?? item.prompt ?? "Untitled"}
                    </p>
                    <p className="text-xs text-muted">{item.status}</p>
                    <div className="mt-1 flex flex-wrap gap-3">
                      <a
                        href={`/configure?design=${encodeURIComponent(item.id)}&shape=contour&roundness=${encodeURIComponent(String(DEFAULT_EDITOR_SETTINGS.cornerRoundness))}&loop=${encodeURIComponent(DEFAULT_EDITOR_SETTINGS.loopPosition)}`}
                        className="inline-flex min-h-12 items-center text-sm font-semibold text-accent"
                      >
                        Order this design
                      </a>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void deleteHistoryDesign(item)}
                        className="inline-flex min-h-12 items-center text-sm font-semibold text-charcoal disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="hidden lg:sticky lg:top-24 lg:block lg:self-start">
        <div className="rounded-2xl border border-border bg-background-elevated p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
            Result
          </p>
          {step === "result" && result?.previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={result.previewUrl}
              alt="AI generated keychain design"
              className="mt-3 max-h-[28rem] w-full rounded-xl bg-warm-wash object-contain"
            />
          ) : (
            <p className="mt-3 text-sm text-muted">
              Your AI image will show here after generation. Nothing is previewed
              before that.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

const LOGO_MAX_EDGE = 1024;

async function decodeLogoFile(
  file: File,
): Promise<{ rgba: Uint8Array; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  let width = bitmap.width;
  let height = bitmap.height;
  const edge = Math.max(width, height);
  if (edge > LOGO_MAX_EDGE) {
    const scale = LOGO_MAX_EDGE / edge;
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Could not read logo");
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const image = ctx.getImageData(0, 0, width, height);
  return { rgba: new Uint8Array(image.data), width, height };
}

async function rgbaToPngFile(
  rgba: Uint8Array,
  width: number,
  height: number,
  originalName: string,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not encode logo");
  const image = ctx.createImageData(width, height);
  image.data.set(rgba);
  ctx.putImageData(image, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((next) => {
      if (next) resolve(next);
      else reject(new Error("Could not encode logo"));
    }, "image/png");
  });
  const base = originalName.replace(/\.[^.]+$/, "") || "logo";
  return new File([blob], `${base}.png`, { type: "image/png" });
}
