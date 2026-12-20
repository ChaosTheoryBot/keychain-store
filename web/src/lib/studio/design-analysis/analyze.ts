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
  type DesignAnalysisResult,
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

export async function analyzeLogoDesign(opts: {
  rgba: Uint8Array;
  width: number;
  height: number;
  loopOverride?: LoopSide | string | null;
  skipVision?: boolean;
}): Promise<DesignAnalysisResult> {
  const started = Date.now();
  const pngBytes = encodeLogoPng(opts.rgba, opts.width, opts.height);
  const contentHash = checksumBytes(pngBytes);
  const key = designAnalysisCacheKey(contentHash);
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

  const fallback = (): DesignAnalysisResult => {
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
    cache.set(key, result);
    return result;
  };

  if (opts.skipVision) return fallback();

  const apiKey = getOpenAIApiKey();
  if (!apiKey) return fallback();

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

  return fallback();
}
