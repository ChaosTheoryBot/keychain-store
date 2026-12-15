/**
 * Ask OpenAI image edit/generation for a solid white Contour plate mask.
 * Bypasses manufacturable prompt wrap — this is a silhouette mask, not artwork.
 */

import OpenAI from "openai";
import { PNG } from "pngjs";
import { studioConfig } from "@/config/studio";
import {
  isModelMissingError,
  noImageModelAvailableMessage,
  profileForImageModel,
  resolveImageModelCandidates,
} from "@/lib/ai/openai-image-models";
import { getOpenAIApiKey } from "@/lib/ai/provider";
import { contourMaskPrompt } from "@/lib/studio/ai-contour/prompts";

export type ContourMaskGeneration = {
  ok: true;
  bytes: Uint8Array;
  mimeType: "image/png";
  model: string;
  provider: "openai";
  estimatedCostCents: number;
  latencyMs: number;
};

export type ContourMaskFailure = {
  ok: false;
  reason: "missing_openai_key" | "provider_error";
  message: string;
};

/**
 * Flatten logo onto transparent PNG for the edit endpoint.
 */
export function logoBytesForMaskEdit(
  rgba: Uint8Array,
  width: number,
  height: number,
): Buffer {
  const png = new PNG({ width, height, colorType: 6 });
  png.data = Buffer.from(rgba);
  return PNG.sync.write(png);
}

export async function generateContourMask(opts: {
  logoRgba: Uint8Array;
  logoWidth: number;
  logoHeight: number;
  loopSide: string;
  /** Issues from prior failed attempts to steer the next mask. */
  feedbackIssues?: string[];
}): Promise<ContourMaskGeneration | ContourMaskFailure> {
  const apiKey = getOpenAIApiKey();
  if (!apiKey) {
    return {
      ok: false,
      reason: "missing_openai_key",
      message: "OPENAI_API_KEY is not set.",
    };
  }

  const client = new OpenAI({ apiKey });
  const preferred = process.env.OPENAI_IMAGE_MODEL?.trim() || null;
  const candidates = await resolveImageModelCandidates(
    client,
    apiKey,
    preferred,
  );

  let prompt = contourMaskPrompt(opts.loopSide);
  if (opts.feedbackIssues?.length) {
    prompt += `\n\nFix these issues from the previous attempt:\n- ${opts.feedbackIssues.join("\n- ")}`;
  }

  const sourcePng = logoBytesForMaskEdit(
    opts.logoRgba,
    opts.logoWidth,
    opts.logoHeight,
  );
  const file = new File([Uint8Array.from(sourcePng)], "logo.png", {
    type: "image/png",
  });

  const tried: string[] = [];
  let lastError: unknown;
  const started = Date.now();

  for (const model of candidates) {
    const profile = profileForImageModel(model);
    if (!profile.supportsEdit) continue;
    tried.push(model);

    try {
      const body: Record<string, unknown> = {
        model: profile.id,
        image: file,
        prompt,
        size: profile.size,
        n: 1,
      };
      if (profile.needsResponseFormat) {
        body.response_format = "b64_json";
      }
      if (profile.supportsTransparent) {
        body.background = "transparent";
        body.output_format = "png";
      }

      const result = (await client.images.edit(
        body as unknown as Parameters<OpenAI["images"]["edit"]>[0],
      )) as {
        data?: Array<{ b64_json?: string | null; url?: string | null }>;
      };

      const first = result.data?.[0];
      let bytes: Uint8Array | null = null;
      if (first?.b64_json) {
        bytes = Uint8Array.from(Buffer.from(first.b64_json, "base64"));
      } else if (first?.url) {
        const res = await fetch(first.url);
        if (!res.ok) throw new Error(`Mask download failed (${res.status})`);
        bytes = new Uint8Array(await res.arrayBuffer());
      }
      if (!bytes?.length) throw new Error("OpenAI returned no mask image");

      return {
        ok: true,
        bytes,
        mimeType: "image/png",
        model: profile.id,
        provider: "openai",
        estimatedCostCents: studioConfig.limits.estimatedCostCentsPerGeneration,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      lastError = err;
      if (isModelMissingError(err)) continue;
      // Non-missing: still try next model once for edit failures.
      continue;
    }
  }

  return {
    ok: false,
    reason: "provider_error",
    message:
      lastError instanceof Error
        ? lastError.message
        : noImageModelAvailableMessage(tried.length ? tried : candidates),
  };
}
