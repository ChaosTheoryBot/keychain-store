/**
 * OpenAI vision analysis → structured JSON decisions.
 * Never calls image generation or edit endpoints.
 */

import OpenAI from "openai";
import { PNG } from "pngjs";
import { getOpenAIApiKey } from "@/lib/ai/provider";
import { checksumBytes } from "@/lib/studio/request-hash";
import {
  deterministicDesignDefaults,
  parseDesignAnalysisJson,
  validateDesignDecisions,
} from "@/lib/studio/design-analysis/defaults";
import {
  designAnalysisSystemPrompt,
  designAnalysisUserPrompt,
} from "@/lib/studio/design-analysis/prompts";
import {
  DESIGN_ANALYSIS_SCHEMA_VERSION,
  type DesignAnalysisJson,
  type DesignAnalysisResult,
  type StoredDesignAnalysis,
} from "@/lib/studio/design-analysis/types";
import type { LoopSide } from "@/lib/preview/plate-geometry";

const VISION_COST_CENTS = 1;
const VISION_MODELS = ["gpt-4o-mini", "gpt-4o"] as const;

const cache = new Map<string, DesignAnalysisResult>();

export function designAnalysisCacheKey(contentHash: string): string {
  return `${contentHash}:v${DESIGN_ANALYSIS_SCHEMA_VERSION}`;
}

export function clearDesignAnalysisCacheForTests(): void {
  cache.clear();
}

function encodeLogoPng(
  rgba: Uint8Array,
  width: number,
  height: number,
): Buffer {
  const png = new PNG({ width, height, colorType: 6 });
  png.data = Buffer.from(rgba);
  return PNG.sync.write(png);
}

export function logoContentHash(
  rgba: Uint8Array,
  width: number,
  height: number,
): string {
  return checksumBytes(encodeLogoPng(rgba, width, height));
}

export function toStoredDesignAnalysis(
  result: DesignAnalysisResult,
): StoredDesignAnalysis {
  return {
    contentHash: result.contentHash,
    schemaVersion: DESIGN_ANALYSIS_SCHEMA_VERSION,
    raw: result.raw,
    usedVision: result.usedVision,
    model: result.model,
  };
}

export function isFreshStoredAnalysis(
  stored: StoredDesignAnalysis | null | undefined,
  contentHash: string,
): stored is StoredDesignAnalysis {
  return Boolean(
    stored &&
      stored.contentHash === contentHash &&
      stored.schemaVersion === DESIGN_ANALYSIS_SCHEMA_VERSION &&
      stored.raw,
  );
}

export function parseStoredDesignAnalysis(
  value: unknown,
): StoredDesignAnalysis | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  if (typeof o.contentHash !== "string" || typeof o.schemaVersion !== "number") {
    return null;
  }
  const raw = o.raw;
  if (!raw || typeof raw !== "object") return null;
  return {
    contentHash: o.contentHash,
    schemaVersion: o.schemaVersion,
    raw: raw as DesignAnalysisJson,
    usedVision: Boolean(o.usedVision),
    model: typeof o.model === "string" ? o.model : null,
  };
}

export async function analyzeLogoDesign(opts: {
  rgba: Uint8Array;
  width: number;
  height: number;
  loopOverride?: LoopSide | string | null;
  skipVision?: boolean;
  cachedAnalysis?: StoredDesignAnalysis | null;
}): Promise<DesignAnalysisResult> {
  const started = Date.now();
  const pngBytes = encodeLogoPng(opts.rgba, opts.width, opts.height);
  const contentHash = checksumBytes(pngBytes);
  const key = designAnalysisCacheKey(contentHash);

  const fromStored = (
    stored: StoredDesignAnalysis,
    usedVision: boolean,
    model: string | null,
  ): DesignAnalysisResult => {
    const decisions = validateDesignDecisions(stored.raw, opts);
    return {
      decisions,
      raw: stored.raw,
      usedVision,
      model,
      estimatedCostCents: 0,
      latencyMs: Date.now() - started,
      cacheHit: true,
      contentHash,
    };
  };

  if (isFreshStoredAnalysis(opts.cachedAnalysis, contentHash)) {
    return fromStored(
      opts.cachedAnalysis,
      opts.cachedAnalysis.usedVision,
      opts.cachedAnalysis.model,
    );
  }

  const cached = cache.get(key);
  if (cached) {
    const decisions = validateDesignDecisions(cached.raw, opts);
    return {
      ...cached,
      decisions,
      cacheHit: true,
      latencyMs: Date.now() - started,
    };
  }

  const fallback = (writeCache: boolean): DesignAnalysisResult => {
    const det = deterministicDesignDefaults(opts);
    const result: DesignAnalysisResult = {
      decisions: det.decisions,
      raw: det.json,
      usedVision: false,
      model: null,
      estimatedCostCents: 0,
      latencyMs: Date.now() - started,
      cacheHit: false,
      contentHash,
    };
    if (writeCache) cache.set(key, result);
    return result;
  };

  // Explicit skip (tests / caps) must not poison a later real analysis.
  if (opts.skipVision) return fallback(false);

  const apiKey = getOpenAIApiKey();
  if (!apiKey) return fallback(true);

  const client = new OpenAI({ apiKey });
  const dataUrl = `data:image/png;base64,${pngBytes.toString("base64")}`;

  for (const model of VISION_MODELS) {
    try {
      const completion = await client.chat.completions.create({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: designAnalysisSystemPrompt() },
          {
            role: "user",
            content: [
              { type: "text", text: designAnalysisUserPrompt() },
              {
                type: "image_url",
                image_url: { url: dataUrl, detail: "high" },
              },
            ],
          },
        ],
        max_tokens: 700,
      });
      const rawText = completion.choices[0]?.message?.content ?? "";
      const parsed = parseDesignAnalysisJson(rawText);
      if (!parsed) continue;
      const result: DesignAnalysisResult = {
        decisions: validateDesignDecisions(parsed, opts),
        raw: parsed,
        usedVision: true,
        model,
        estimatedCostCents: VISION_COST_CENTS,
        latencyMs: Date.now() - started,
        cacheHit: false,
        contentHash,
      };
      cache.set(key, result);
      return result;
    } catch {
      continue;
    }
  }

  return fallback(true);
}
