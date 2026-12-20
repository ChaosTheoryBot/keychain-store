"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  DEFAULT_STUDIO_STYLE,
  STUDIO_STYLES,
  type StudioStyle,
} from "@/config/studio";
import {
  AMS_MAX_FILAMENT_COLORS,
  PRINT_LIMITS,
} from "@/config/print-defaults";
import { HOLE_PLACEMENT_OPTIONS } from "@/config/product";
import {
  DEFAULT_EDITOR_SETTINGS,
  SHAPE_STYLE_OPTIONS,
  editorSettingsEqual,
  normalizeEditorSettings,
  roundnessFromStyle,
  shapeModeFromStyle,
  type EditorSettings,
} from "@/lib/studio/editor-settings";
import { DesignPreview2d } from "@/components/studio/design-preview-2d";
import {
  MaskReviewPanel,
  type MaskReviewState,
} from "@/components/studio/mask-review-panel";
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
import { resolveConfirmAssetId } from "@/lib/studio/confirm-asset";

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
  maskReview?: MaskReviewState | null;
};

type Props = {
  signedIn: boolean;
  userEmail: string | null;
};

type CreateMode = "ai" | "plain_logo";

const PROMPT_PLACEHOLDER =
  "Describe your company logo or the design you want…";

const PROMPT_MIN_HEIGHT_PX = 72;
const PROMPT_MAX_HEIGHT_PX = 240;

export function StudioClient({ signedIn, userEmail }: Props) {
  const [mode, setMode] = useState<CreateMode>("ai");
  const [prompt, setPrompt] = useState("");
  const [promptFocused, setPromptFocused] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [style, setStyle] = useState<StudioStyle>(DEFAULT_STUDIO_STYLE);
  const [maxColors, setMaxColors] = useState<number>(AMS_MAX_FILAMENT_COLORS);
  const [amsCeiling, setAmsCeiling] = useState<number>(AMS_MAX_FILAMENT_COLORS);
  const [file, setFile] = useState<File | null>(null);
  const [uploadQuality, setUploadQuality] = useState<QualityAssessment | null>(
    null,
  );
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<StageProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GenResult | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [editor, setEditor] = useState<EditorSettings>(DEFAULT_EDITOR_SETTINGS);
  const [editorTouched, setEditorTouched] = useState(false);
  const shape = shapeModeFromStyle(editor.shapeStyle);
  const cornerRoundness = roundnessFromStyle(
    editor.shapeStyle,
    editor.cornerRoundness,
  );
  const holePlacement = editor.loopPosition;
  const [bakedPlateUrl, setBakedPlateUrl] = useState<string | null>(null);
  const [contourStatus, setContourStatus] = useState<
    "idle" | "generating" | "ready" | "fallback" | null
  >(null);
  const [contourNote, setContourNote] = useState<string | null>(null);
  const [qualityIssues, setQualityIssues] = useState<string[]>([]);
  const [qualityOk, setQualityOk] = useState(true);
  const contourReqRef = useRef(0);

  async function assessFile(next: File | null) {
    setUploadQuality(null);
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
      setLocalPreviewUrl(null);
    }
    if (!next) return;
    setLocalPreviewUrl(URL.createObjectURL(next));
    try {
      const buf = await next.arrayBuffer();
      const bmp = await createImageBitmap(new Blob([buf], { type: next.type }));
      const canvas = document.createElement("canvas");
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(bmp, 0, 0);
      const imgW = bmp.width;
      const imgH = bmp.height;
      bmp.close();
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const assessment = assessArtworkQuality({
        rgba: new Uint8Array(img.data.buffer),
        width: img.width,
        height: img.height,
        targetWidthMm: 75,
      });
      setUploadQuality(assessment);
      if (!editorTouched) {
        setEditor((prev) => ({
          ...prev,
          loopPosition: imgW >= imgH * 1.2 ? "left" : "top",
        }));
      }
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

  useLayoutEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(
      PROMPT_MAX_HEIGHT_PX,
      Math.max(PROMPT_MIN_HEIGHT_PX, el.scrollHeight),
    );
    el.style.height = `${next}px`;
  }, [prompt, mode]);

  useEffect(() => {
    void (async () => {
      try {
        const settingsRes = await fetch("/api/studio/settings");
        if (settingsRes.ok) {
          const settings = await settingsRes.json();
          const ceiling =
            Number(settings.maxFilamentColors) || AMS_MAX_FILAMENT_COLORS;
          setAmsCeiling(ceiling);
          setMaxColors((prev) => Math.min(prev, ceiling));
        }
      } catch {
        /* ignore */
      }
    })();
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  async function createDesign(
    regenerate = false,
  ): Promise<GenResult | null> {
    if (!signedIn) {
      setError("Sign in required. Anonymous generation is disabled.");
      return null;
    }
    if (mode === "ai") {
      const trimmedPrompt = prompt.trim();
      if (trimmedPrompt.length < 3) {
        setError(
          "Add a short prompt (at least 3 characters). The example hint is not submitted.",
        );
        return null;
      }
    } else if (!file) {
      setError("Upload a logo image for the plain-logo path (no AI).");
      return null;
    }
    if (file && uploadQuality?.outcome === "reject") {
      setError(
        `Upload scored ${uploadQuality.score}/100 and was rejected. Fix the notes below, then try again.`,
      );
      return null;
    }

    const form = new FormData();
    if (mode === "ai") {
      form.set("prompt", prompt.trim());
      form.set("style", style);
    } else {
      form.set("prompt", "Plain logo upload — no AI restyle");
      form.set("style", "Clean logo");
      form.set("plainLogo", "1");
    }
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
      setBakedPlateUrl(null);
      return null;
    }
    const next = data as GenResult;
    setResult(next);
    if (next.quality) {
      setUploadQuality(next.quality ?? null);
    }
    await loadHistory();
    return next;
  }

  const requestContour = useCallback(
    async (
      designId: string,
      assetId: string | null | undefined,
      settings: EditorSettings,
      sendEditor: boolean,
      logoDataUrl?: string | null,
    ) => {
      const reqId = ++contourReqRef.current;
      setContourStatus("generating");
      setContourNote(null);
      try {
        const res = await fetch("/api/studio/contour", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            designId,
            assetId: assetId || undefined,
            holePlacement: settings.loopPosition,
            ...(typeof logoDataUrl === "string" &&
            logoDataUrl.startsWith("data:image")
              ? { logoDataUrl }
              : {}),
            ...(sendEditor
              ? {
                  sizeMm: settings.sizeMm,
                  contourThicknessMm: settings.contourThicknessMm,
                  smoothness: settings.smoothness,
                  backingColor: settings.backingColor,
                  loopDiameterMm: settings.loopDiameterMm,
                  bridgeThicknessMm: settings.bridgeThicknessMm,
                  shapeStyle: settings.shapeStyle,
                  cornerRoundness: settings.cornerRoundness,
                }
              : {}),
          }),
        });
        const data = await res.json();
        if (reqId !== contourReqRef.current) return;
        if (data.editorSettings && typeof data.editorSettings === "object") {
          setEditor((prev) => {
            if (sendEditor) return prev;
            const next = normalizeEditorSettings(
              data.editorSettings as EditorSettings,
            );
            return editorSettingsEqual(prev, next) ? prev : next;
          });
        }
        if (!res.ok) {
          setContourStatus("fallback");
          setContourNote(
            data.error
              ? `Standard outline used — ${String(data.error)}`
              : "Standard outline used — AI Contour unavailable.",
          );
          setBakedPlateUrl(null);
          return;
        }
        const url =
          (typeof data.previewUrl === "string" && data.previewUrl) ||
          (typeof data.previewDataUrl === "string" && data.previewDataUrl) ||
          null;
        const issues = Array.isArray(data.quality?.issues)
          ? (data.quality.issues as string[])
          : [];
        const passed = data.qualityOk !== false && issues.length === 0;
        setQualityOk(passed);
        setQualityIssues(issues);
        if (!passed) {
          setBakedPlateUrl(null);
          setContourStatus("fallback");
          setContourNote(
            issues[0] ??
              "This plate did not pass manufacturing checks, so it is not shown.",
          );
          return;
        }
        setBakedPlateUrl(url);
        if (data.usedFallback || data.source === "geometric") {
          setContourStatus("fallback");
          setContourNote(
            typeof data.userNote === "string"
              ? data.userNote
              : "Standard outline used — AI Contour unavailable or not approved.",
          );
        } else {
          setContourStatus("ready");
          setContourNote(null);
        }
      } catch {
        if (reqId !== contourReqRef.current) return;
        setContourStatus("fallback");
        setContourNote(
          "Standard outline used — AI Contour unavailable or not approved.",
        );
        setBakedPlateUrl(null);
      }
    },
    [],
  );

  useEffect(() => {
    if (!result?.designId || !signedIn) {
      return;
    }
    if (result.maskReview?.required) {
      return;
    }
    const handle = window.setTimeout(() => {
      void requestContour(
        result.designId,
        result.assetId,
        editor,
        editorTouched,
        result.previewUrl,
      );
    }, 280);
    return () => window.clearTimeout(handle);
  }, [
    result?.designId,
    result?.assetId,
    result?.maskReview?.required,
    result?.previewUrl,
    editor,
    editorTouched,
    signedIn,
    requestContour,
  ]);

  async function onGenerate(regenerate = false) {
    setError(null);
    setConfirmed(false);
    setBusy(true);
    setBakedPlateUrl(null);
    setContourStatus(null);
    setContourNote(null);
    setEditor(DEFAULT_EDITOR_SETTINGS);
    setEditorTouched(false);
    const ticker = createStageTicker(setProgress);
    try {
      await createDesign(regenerate);
    } catch {
      setError("Network error while generating.");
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
    // Plain logo: preview can look ready from the local upload alone.
    // Create the design first when Confirm is pressed without a prior result.
    if (!result && !(mode === "plain_logo" && file)) return;

    setError(null);
    setBusy(true);
    const needsCreate = !result && mode === "plain_logo";
    const ticker = needsCreate ? createStageTicker(setProgress) : null;
    try {
      let current = result;
      if (!current) {
        current = await createDesign(false);
        if (!current) return;
      }

      const match = history.find((h) => h.id === current.designId);
      const assetId = resolveConfirmAssetId({
        resultAssetId: current.assetId,
        latestAssetId: match?.configuration?.latestAssetId,
        approvedAssetId: match?.approved_asset_id,
      });

      const body: Record<string, unknown> = {
        designId: current.designId,
        shape,
        cornerRoundness,
        holePlacement,
        sizeMm: editor.sizeMm,
        contourThicknessMm: editor.contourThicknessMm,
        smoothness: editor.smoothness,
        backingColor: editor.backingColor,
        loopDiameterMm: editor.loopDiameterMm,
        bridgeThicknessMm: editor.bridgeThicknessMm,
        shapeStyle: editor.shapeStyle,
      };
      // Only send assetId when we have a real one — approve resolves from the
      // design when omitted (and local DEV_ONLY accepts non-uuid design ids).
      if (assetId) body.assetId = assetId;

      const res = await fetch("/api/studio/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not save design");
        return;
      }
      // Prefer baked plate preview from approve when returned.
      if (data.previewUrl && typeof data.previewUrl === "string") {
        setResult((prev) =>
          prev ? { ...prev, previewUrl: data.previewUrl as string } : prev,
        );
        setBakedPlateUrl(data.previewUrl as string);
      }
      if (typeof data.userNote === "string" && data.userNote) {
        setContourNote(data.userNote);
        setContourStatus("fallback");
      }
      setConfirmed(true);
      await loadHistory();
      // Notify owner inbox (best-effort) + open order flow
      try {
        await fetch("/api/studio/confirm-order-hook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ designId: current.designId }),
        });
      } catch {
        /* optional */
      }
    } catch {
      setError("Network error while saving design.");
    } finally {
      ticker?.stop(true);
      setBusy(false);
      if (ticker) setTimeout(() => setProgress(null), 1200);
    }
  }

  const canConfirm =
    signedIn &&
    !busy &&
    !confirmed &&
    qualityOk &&
    !result?.maskReview?.required &&
    (result != null || (mode === "plain_logo" && file != null));

  const previewUrl = result?.previewUrl ?? localPreviewUrl;

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:py-14">
      <section>
        <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
          Design Studio
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Design your 2D image
        </h1>
        <p className="mt-3 max-w-xl text-muted">
          AI design or logo upload. Uploaded logos keep their original pixels.
          We&apos;ll print each confirmed image as a keychain.
        </p>

        {!signedIn ? (
          <div className="mt-6 rounded-2xl border border-border bg-warm-wash p-4 text-sm text-charcoal">
            Sign in to create designs.{" "}
            <a href="/login?next=/studio" className="font-semibold text-accent">
              Sign in
            </a>{" "}
            or{" "}
            <a href="/signup?next=/studio" className="font-semibold text-accent">
              create an account
            </a>
            .
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted">Signed in as {userEmail}</p>
        )}

        <fieldset className="mt-8">
          <legend className="text-sm font-medium text-charcoal">
            How do you want to create?
          </legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(
              [
                { id: "ai", label: "AI design" },
                { id: "plain_logo", label: "Plain logo only" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setMode(m.id);
                  setError(null);
                  setConfirmed(false);
                }}
                className={`min-h-11 rounded-full px-4 py-2.5 text-sm font-semibold transition ${
                  mode === m.id
                    ? "bg-accent text-accent-foreground"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-soft-gray">
            {mode === "ai"
              ? "Describe an original design, or upload a logo to keep it unchanged."
              : "Your logo becomes the design — original pixels are kept."}
          </p>
        </fieldset>

        <label className="mt-6 block text-sm font-medium text-charcoal">
          {mode === "plain_logo" ? "Logo upload" : "Logo upload (optional)"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/*"
            className="mt-2 block w-full text-sm file:mr-3 file:rounded-full file:border-0 file:bg-accent file:px-4 file:py-2 file:text-sm file:font-semibold file:text-accent-foreground"
            onChange={(e) => {
              const next = e.target.files?.[0] ?? null;
              setFile(next);
              void assessFile(next);
              setConfirmed(false);
            }}
          />
          <span className="mt-1 block text-xs text-soft-gray">
            Phone-friendly: pick from files, photos, or camera. PNG/JPEG/WebP preferred.
          </span>
        </label>

        {uploadQuality ? <QualityGatePanel assessment={uploadQuality} /> : null}

        {mode === "ai" ? (
          <>
            <label className="mt-6 block text-sm font-medium text-charcoal">
              Prompt
              <textarea
                ref={promptRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onFocus={() => setPromptFocused(true)}
                onBlur={() => setPromptFocused(false)}
                rows={3}
                className="mt-2 w-full resize-none overflow-y-auto rounded-xl border border-border bg-background-elevated px-3 py-2.5 text-sm outline-none ring-accent focus:ring-2"
                style={{
                  minHeight: PROMPT_MIN_HEIGHT_PX,
                  maxHeight: PROMPT_MAX_HEIGHT_PX,
                }}
                placeholder={promptFocused ? "" : PROMPT_PLACEHOLDER}
              />
            </label>

            <fieldset className="mt-6">
              <legend className="text-sm font-medium text-charcoal">Style</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {STUDIO_STYLES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStyle(s)}
                    className={`min-h-11 rounded-full px-3 py-2 text-xs font-semibold transition ${
                      style === s
                        ? "bg-accent text-accent-foreground"
                        : "border border-border bg-background-elevated text-charcoal"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </fieldset>
          </>
        ) : null}

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-charcoal">
            Shape style
          </legend>
          <p className="mt-1 text-xs text-soft-gray">
            Natural contour follows the artwork outline. Other styles regenerate
            the backing without changing the uploaded logo.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {SHAPE_STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setEditorTouched(true);
                  setEditor((prev) => ({ ...prev, shapeStyle: opt.id }));
                  setConfirmed(false);
                }}
                className={`min-h-11 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  editor.shapeStyle === opt.id
                    ? "bg-accent text-accent-foreground"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </fieldset>

        {editor.shapeStyle === "rounded_rectangle" ? (
          <label className="mt-4 block text-sm font-medium text-charcoal">
            Corner roundness
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(editor.cornerRoundness * 100)}
              onChange={(e) => {
                setEditorTouched(true);
                setEditor((prev) => ({
                  ...prev,
                  cornerRoundness: Number(e.target.value) / 100,
                }));
                setConfirmed(false);
              }}
              className="mt-2 w-full accent-[var(--accent)]"
            />
            <span className="mt-1 block text-xs text-soft-gray">
              {Math.round(editor.cornerRoundness * 100)}% — square → circle / oval
            </span>
          </label>
        ) : null}

        <label className="mt-4 block text-sm font-medium text-charcoal">
          Overall size
          <input
            type="range"
            min={PRINT_LIMITS.minWidthMm}
            max={PRINT_LIMITS.maxWidthMm}
            step={1}
            value={editor.sizeMm}
            onChange={(e) => {
              setEditorTouched(true);
              setEditor((prev) => ({ ...prev, sizeMm: Number(e.target.value) }));
              setConfirmed(false);
            }}
            className="mt-2 w-full accent-[var(--accent)]"
          />
          <span className="mt-1 block text-xs text-soft-gray">
            {editor.sizeMm} mm including the keyring loop
          </span>
        </label>

        <label className="mt-4 block text-sm font-medium text-charcoal">
          Contour thickness
          <input
            type="range"
            min={Math.round(PRINT_LIMITS.minBorderMm * 10)}
            max={Math.round(PRINT_LIMITS.maxBorderMm * 10)}
            step={1}
            value={Math.round(editor.contourThicknessMm * 10)}
            onChange={(e) => {
              setEditorTouched(true);
              setEditor((prev) => ({
                ...prev,
                contourThicknessMm: Number(e.target.value) / 10,
              }));
              setConfirmed(false);
            }}
            className="mt-2 w-full accent-[var(--accent)]"
          />
          <span className="mt-1 block text-xs text-soft-gray">
            {editor.contourThicknessMm.toFixed(1)} mm
          </span>
        </label>

        <label className="mt-4 block text-sm font-medium text-charcoal">
          Contour smoothness
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(editor.smoothness * 100)}
            onChange={(e) => {
              setEditorTouched(true);
              setEditor((prev) => ({
                ...prev,
                smoothness: Number(e.target.value) / 100,
              }));
              setConfirmed(false);
            }}
            className="mt-2 w-full accent-[var(--accent)]"
          />
          <span className="mt-1 block text-xs text-soft-gray">
            {Math.round(editor.smoothness * 100)}%
          </span>
        </label>

        <label className="mt-4 block text-sm font-medium text-charcoal">
          Backing color
          <input
            type="color"
            value={editor.backingColor.toLowerCase()}
            onChange={(e) => {
              setEditorTouched(true);
              setEditor((prev) => ({
                ...prev,
                backingColor: e.target.value.toUpperCase(),
              }));
              setConfirmed(false);
            }}
            className="mt-2 h-11 w-20 cursor-pointer rounded-lg border border-border bg-background-elevated"
          />
        </label>

        <fieldset className="mt-4">
          <legend className="text-sm font-medium text-charcoal">Loop side</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {HOLE_PLACEMENT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setEditorTouched(true);
                  setEditor((prev) => ({ ...prev, loopPosition: opt.id }));
                  setConfirmed(false);
                }}
                className={`min-h-11 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  holePlacement === opt.id
                    ? "bg-accent text-accent-foreground"
                    : "border border-border bg-background-elevated text-charcoal"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </fieldset>

        <label className="mt-4 block text-sm font-medium text-charcoal">
          Loop diameter
          <input
            type="range"
            min={PRINT_LIMITS.minHoleDiameterMm}
            max={PRINT_LIMITS.maxHoleDiameterMm}
            step={0.5}
            value={editor.loopDiameterMm}
            onChange={(e) => {
              setEditorTouched(true);
              setEditor((prev) => ({
                ...prev,
                loopDiameterMm: Number(e.target.value),
              }));
              setConfirmed(false);
            }}
            className="mt-2 w-full accent-[var(--accent)]"
          />
          <span className="mt-1 block text-xs text-soft-gray">
            {editor.loopDiameterMm} mm
          </span>
        </label>

        <label className="mt-4 block text-sm font-medium text-charcoal">
          Bridge thickness
          <input
            type="range"
            min={20}
            max={80}
            step={1}
            value={Math.round(editor.bridgeThicknessMm * 10)}
            onChange={(e) => {
              setEditorTouched(true);
              setEditor((prev) => ({
                ...prev,
                bridgeThicknessMm: Number(e.target.value) / 10,
              }));
              setConfirmed(false);
            }}
            className="mt-2 w-full accent-[var(--accent)]"
          />
          <span className="mt-1 block text-xs text-soft-gray">
            {editor.bridgeThicknessMm.toFixed(1)} mm
          </span>
        </label>

        {progress ? <GenerationProgress progress={progress} /> : null}

        {result?.maskReview?.required ? (
          <MaskReviewPanel
            review={result.maskReview}
            busy={busy}
            onConfirm={async (maskPngBase64) => {
              setBusy(true);
              setError(null);
              try {
                const res = await fetch("/api/studio/mask", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    designId: result.designId,
                    maskPngBase64,
                    originalDataUrl: result.maskReview?.originalDataUrl,
                  }),
                });
                const data = await res.json();
                if (!res.ok) {
                  setError(data.error ?? "Could not save the mask");
                  return;
                }
                setResult((prev) =>
                  prev
                    ? {
                        ...prev,
                        assetId:
                          typeof data.assetId === "string"
                            ? data.assetId
                            : prev.assetId,
                        previewUrl:
                          typeof data.previewDataUrl === "string"
                            ? data.previewDataUrl
                            : prev.previewUrl,
                        maskReview: prev.maskReview
                          ? { ...prev.maskReview, required: false, reviewed: true }
                          : prev.maskReview,
                      }
                    : prev,
                );
                setConfirmed(false);
              } catch {
                setError("Network error while saving the mask.");
              } finally {
                setBusy(false);
              }
            }}
          />
        ) : null}

        <div className="mt-8 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy || !signedIn}
            onClick={() => void onGenerate(false)}
            className="min-h-12 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover disabled:opacity-50"
          >
            {busy
              ? "Working…"
              : mode === "plain_logo"
                ? "Create from logo"
                : "Generate image"}
          </button>
          {mode === "ai" ? (
            <button
              type="button"
              disabled={busy || !signedIn || !result}
              onClick={() => void onGenerate(true)}
              className="min-h-12 rounded-full border border-border bg-background-elevated px-5 py-3 text-sm font-semibold text-charcoal disabled:opacity-50"
            >
              Regenerate
            </button>
          ) : null}
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => void onConfirm()}
            className="min-h-12 rounded-full border border-accent px-5 py-3 text-sm font-semibold text-accent disabled:opacity-50"
          >
            {confirmed ? "Saved to My Designs" : "Confirm design"}
          </button>
          {confirmed && result ? (
            <a
              href={`/configure?design=${encodeURIComponent(result.designId)}&shape=${encodeURIComponent(shape)}&roundness=${encodeURIComponent(String(cornerRoundness))}&loop=${encodeURIComponent(holePlacement)}`}
              className="inline-flex min-h-12 items-center rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover"
            >
              Continue to order
            </a>
          ) : null}
          <a
            href="/designs"
            className="inline-flex min-h-12 items-center rounded-full border border-border px-5 py-3 text-sm font-semibold text-charcoal"
          >
            My Designs
          </a>
        </div>

        {error ? (
          <p className="mt-4 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}

        {qualityIssues.length ? (
          <ul className="mt-4 space-y-1 text-sm text-red-700" role="alert">
            {qualityIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        ) : null}

        {result ? (
          <div className="mt-6 space-y-3 rounded-2xl border border-border bg-background-elevated p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
              Latest image ·{" "}
              <span className="text-charcoal">
                {mode === "plain_logo" ? "plain logo" : result.provider}
              </span>
            </p>
            {result.previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={result.previewUrl}
                alt="Generated design"
                className="max-h-64 w-full rounded-xl bg-warm-wash object-contain"
              />
            ) : null}
            {result.warnings.length ? (
              <ul className="space-y-1 text-xs text-amber-800">
                {result.warnings.map((w) => (
                  <li key={w.code + w.message}>⚠ {w.message}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">Ready for MakerWorld handoff.</p>
            )}
          </div>
        ) : null}

        <div className="mt-10">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-charcoal">
              Recent designs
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
              Confirmed designs also appear under{" "}
              <a href="/designs" className="font-semibold text-accent">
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
                    <a
                      href={`/configure?design=${encodeURIComponent(item.id)}&shape=${encodeURIComponent(shape)}&roundness=${encodeURIComponent(String(cornerRoundness))}&loop=${encodeURIComponent(holePlacement)}`}
                      className="text-xs font-semibold text-accent"
                    >
                      Order this design
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="lg:sticky lg:top-24 lg:self-start">
        <DesignPreview2d
          imageUrl={result?.maskReview?.required ? null : previewUrl}
          bakedPlateUrl={result?.maskReview?.required ? null : bakedPlateUrl}
          shape={shape}
          cornerRoundness={cornerRoundness}
          holePlacement={holePlacement}
          contourStatus={result?.maskReview?.required ? null : contourStatus}
          contourNote={
            result?.maskReview?.required
              ? "Review the foreground mask before the plate is generated."
              : contourNote
          }
        />
        <p className="mt-2 text-xs text-muted">
          Adjust size, contour, backing, loop, and bridges. The uploaded logo
          pixels stay original; changing these settings regenerates the backing
          without another AI analysis. Confirm stores the approved silhouette
          for MakerWorld.
        </p>
      </section>
    </div>
  );
}
