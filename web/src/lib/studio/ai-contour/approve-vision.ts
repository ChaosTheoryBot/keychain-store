/**
 * Vision-model Contour approval → structured JSON {approved, score, issues}.
 */

import OpenAI from "openai";
import { getOpenAIApiKey } from "@/lib/ai/provider";
import {
  contourVisionSystemPrompt,
  contourVisionUserPrompt,
} from "@/lib/studio/ai-contour/prompts";

export type VisionApproval = {
  approved: boolean;
  score: number;
  issues: string[];
  model: string;
  latencyMs: number;
  estimatedCostCents: number;
  raw?: string;
};

export type VisionApprovalFailure = {
  ok: false;
  reason: "missing_openai_key" | "provider_error" | "parse_error";
  message: string;
};

const VISION_COST_CENTS = 1;
const VISION_MODELS = ["gpt-4o-mini", "gpt-4o"] as const;

export async function approveContourWithVision(opts: {
  /** Checkerboard-composited candidate PNG. */
  previewPng: Buffer;
  /** Optional mask preview PNG. */
  maskPng?: Buffer;
  loopSide: string;
  attempt: number;
  priorIssues?: string[];
}): Promise<{ ok: true; result: VisionApproval } | VisionApprovalFailure> {
  const apiKey = getOpenAIApiKey();
  if (!apiKey) {
    return {
      ok: false,
      reason: "missing_openai_key",
      message: "OPENAI_API_KEY is not set.",
    };
  }

  const client = new OpenAI({ apiKey });
  const started = Date.now();
  const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [
    {
      type: "text",
      text: contourVisionUserPrompt({
        loopSide: opts.loopSide,
        attempt: opts.attempt,
        priorIssues: opts.priorIssues,
      }),
    },
    {
      type: "image_url",
      image_url: {
        url: `data:image/png;base64,${opts.previewPng.toString("base64")}`,
        detail: "high",
      },
    },
  ];
  if (opts.maskPng) {
    content.push({
      type: "text",
      text: "Second image is the solid plate mask (white = plate).",
    });
    content.push({
      type: "image_url",
      image_url: {
        url: `data:image/png;base64,${opts.maskPng.toString("base64")}`,
        detail: "low",
      },
    });
  }

  let lastError: unknown;
  for (const model of VISION_MODELS) {
    try {
      const completion = await client.chat.completions.create({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: contourVisionSystemPrompt() },
          { role: "user", content },
        ],
        max_tokens: 400,
      });

      const raw = completion.choices[0]?.message?.content ?? "";
      const parsed = parseVisionJson(raw);
      if (!parsed) {
        return {
          ok: false,
          reason: "parse_error",
          message: "Vision model returned non-JSON approval payload.",
        };
      }

      return {
        ok: true,
        result: {
          approved: parsed.approved,
          score: parsed.score,
          issues: parsed.issues,
          model,
          latencyMs: Date.now() - started,
          estimatedCostCents: VISION_COST_CENTS,
          raw,
        },
      };
    } catch (err) {
      lastError = err;
      continue;
    }
  }

  return {
    ok: false,
    reason: "provider_error",
    message:
      lastError instanceof Error
        ? lastError.message
        : "Vision approval failed.",
  };
}

function parseVisionJson(
  raw: string,
): { approved: boolean; score: number; issues: string[] } | null {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "");
    const obj = JSON.parse(cleaned) as Record<string, unknown>;
    const approved = Boolean(obj.approved);
    const score = Math.max(
      0,
      Math.min(100, Number(obj.score) || (approved ? 80 : 40)),
    );
    const issues = Array.isArray(obj.issues)
      ? obj.issues.map((x) => String(x)).filter(Boolean).slice(0, 12)
      : [];
    return { approved, score, issues };
  } catch {
    return null;
  }
}
