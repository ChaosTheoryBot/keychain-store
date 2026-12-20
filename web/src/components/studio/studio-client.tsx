"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DEFAULT_STUDIO_STYLE } from "@/config/studio";
import { DEFAULT_EDITOR_SETTINGS } from "@/lib/studio/editor-settings";
import { GenerationProgress } from "@/components/studio/generation-progress";
import {
  createStageTicker,
  type StageProgress,
} from "@/lib/studio/generation-stages";
import { resolveConfirmAssetId } from "@/lib/studio/confirm-asset";
import {
  composeCustomerPrompt,
  promptMeetsMinimum,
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

type Step = "prompt" | "ask_changes" | "change_prompt" | "result";

const PROMPT_PLACEHOLDER =
  "Describe the keychain design you want…";

const PROMPT_MIN_HEIGHT_PX = 72;
const PROMPT_MAX_HEIGHT_PX = 240;

export function StudioClient({ signedIn, userEmail }: Props) {
  const [step, setStep] = useState<Step>("prompt");
  const [prompt, setPrompt] = useState("");
  const [changes, setChanges] = useState("");
  const [promptFocused, setPromptFocused] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const changeRef = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<StageProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GenResult | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [confirmed, setConfirmed] = useState(false);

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

  useLayoutEffect(() => {
    const el = step === "change_prompt" ? changeRef.current : promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(
      PROMPT_MAX_HEIGHT_PX,
      Math.max(PROMPT_MIN_HEIGHT_PX, el.scrollHeight),
    );
    el.style.height = `${next}px`;
  }, [prompt, changes, step]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  async function createDesign(
    regenerate = false,
  ): Promise<GenResult | null> {
    if (!signedIn) {
      setError("Sign in required. Anonymous generation is disabled.");
      return null;
    }
    const finalPrompt = composeCustomerPrompt(
      prompt,
      step === "change_prompt" || changes.trim() ? changes : "",
    );
    if (!promptMeetsMinimum(finalPrompt)) {
      setError(
        "Add a short prompt (at least 3 characters). The example hint is not submitted.",
      );
      return null;
    }

    const form = new FormData();
    form.set("prompt", finalPrompt);
    form.set("style", DEFAULT_STUDIO_STYLE);
    if (regenerate && result?.designId) {
      form.set("designId", result.designId);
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
    setStep("result");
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

    setError(null);
    setBusy(true);
    try {
      const match = history.find((h) => h.id === result.designId);
      const assetId = resolveConfirmAssetId({
        resultAssetId: result.assetId,
        latestAssetId: match?.configuration?.latestAssetId,
        approvedAssetId: match?.approved_asset_id,
      });

      const editor = DEFAULT_EDITOR_SETTINGS;
      const body: Record<string, unknown> = {
        designId: result.designId,
        shape: "contour",
        cornerRoundness: editor.cornerRoundness,
        holePlacement: editor.loopPosition,
        sizeMm: editor.sizeMm,
        contourThicknessMm: editor.contourThicknessMm,
        smoothness: editor.smoothness,
        backingColor: editor.backingColor,
        loopDiameterMm: editor.loopDiameterMm,
        bridgeThicknessMm: editor.bridgeThicknessMm,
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

  const canConfirm = signedIn && !busy && !confirmed && result != null;

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:py-14">
      <section>
        <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
          Design Studio
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Design your keychain
        </h1>
        <p className="mt-3 max-w-xl text-muted">
          Start with a prompt. We generate the image with AI using only the
          store colors, then you can confirm it for printing.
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

        {step === "prompt" ? (
          <label className="mt-8 block text-sm font-medium text-charcoal">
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
        ) : null}

        {step === "ask_changes" ? (
          <div className="mt-8 rounded-2xl border border-border bg-background-elevated p-4">
            <p className="text-sm font-medium text-charcoal">
              Should there be any changes?
            </p>
            <p className="mt-2 text-sm text-muted">{prompt.trim()}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                disabled={busy || !signedIn}
                onClick={() => {
                  setChanges("");
                  void onGenerate(false);
                }}
                className="min-h-12 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
              >
                No, generate
              </button>
              <button
                type="button"
                disabled={busy || !signedIn}
                onClick={() => {
                  setStep("change_prompt");
                  setError(null);
                }}
                className="min-h-12 rounded-full border border-border bg-background-elevated px-5 py-3 text-sm font-semibold text-charcoal disabled:opacity-50"
              >
                Yes, I want changes
              </button>
            </div>
          </div>
        ) : null}

        {step === "change_prompt" ? (
          <div className="mt-8">
            <p className="text-sm text-muted">Original prompt: {prompt.trim()}</p>
            <label className="mt-4 block text-sm font-medium text-charcoal">
              What should change?
              <textarea
                ref={changeRef}
                value={changes}
                onChange={(e) => setChanges(e.target.value)}
                rows={3}
                className="mt-2 w-full resize-none overflow-y-auto rounded-xl border border-border bg-background-elevated px-3 py-2.5 text-sm outline-none ring-accent focus:ring-2"
                style={{
                  minHeight: PROMPT_MIN_HEIGHT_PX,
                  maxHeight: PROMPT_MAX_HEIGHT_PX,
                }}
                placeholder="Describe the changes…"
              />
            </label>
          </div>
        ) : null}

        {progress ? <GenerationProgress progress={progress} /> : null}

        <div className="mt-8 flex flex-wrap gap-3">
          {step === "prompt" ? (
            <button
              type="button"
              disabled={busy || !signedIn}
              onClick={() => {
                if (!promptMeetsMinimum(prompt)) {
                  setError(
                    "Add a short prompt (at least 3 characters). The example hint is not submitted.",
                  );
                  return;
                }
                setError(null);
                setStep("ask_changes");
              }}
              className="min-h-12 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover disabled:opacity-50"
            >
              Continue
            </button>
          ) : null}
          {step === "change_prompt" ? (
            <button
              type="button"
              disabled={busy || !signedIn}
              onClick={() => {
                if (!promptMeetsMinimum(changes)) {
                  setError("Describe the changes in a short prompt.");
                  return;
                }
                void onGenerate(Boolean(result));
              }}
              className="min-h-12 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
            >
              {busy ? "Working…" : "Generate image"}
            </button>
          ) : null}
          {step === "result" ? (
            <>
              <button
                type="button"
                disabled={busy || !signedIn}
                onClick={() => {
                  setConfirmed(false);
                  setStep("ask_changes");
                }}
                className="min-h-12 rounded-full border border-border bg-background-elevated px-5 py-3 text-sm font-semibold text-charcoal disabled:opacity-50"
              >
                Ask for changes
              </button>
              <button
                type="button"
                disabled={!canConfirm}
                onClick={() => void onConfirm()}
                className="min-h-12 rounded-full border border-accent px-5 py-3 text-sm font-semibold text-accent disabled:opacity-50"
              >
                {confirmed ? "Saved to My Designs" : "Confirm design"}
              </button>
            </>
          ) : null}
          {confirmed && result ? (
            <a
              href={`/configure?design=${encodeURIComponent(result.designId)}&shape=contour&roundness=${encodeURIComponent(String(DEFAULT_EDITOR_SETTINGS.cornerRoundness))}&loop=${encodeURIComponent(DEFAULT_EDITOR_SETTINGS.loopPosition)}`}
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

        {result && step === "result" ? (
          <div className="mt-6 space-y-3 rounded-2xl border border-border bg-background-elevated p-4">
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
              <ul className="space-y-1 text-xs text-amber-800">
                {result.warnings.map((w) => (
                  <li key={w.code + w.message}>⚠ {w.message}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">Ready to confirm for printing.</p>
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
                      href={`/configure?design=${encodeURIComponent(item.id)}&shape=contour&roundness=${encodeURIComponent(String(DEFAULT_EDITOR_SETTINGS.cornerRoundness))}&loop=${encodeURIComponent(DEFAULT_EDITOR_SETTINGS.loopPosition)}`}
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
