import OpenAI from "openai";
import type {
  ImageGenerationRequest,
  ImageGenerationResult,
  ImageGenerator,
} from "@/lib/ai/types";
import { wrapManufacturablePrompt } from "@/lib/ai/prompt-wrap";
import { studioConfig } from "@/config/studio";
import {
  isModelMissingError,
  noImageModelAvailableMessage,
  profileForImageModel,
  resolveImageModelCandidates,
  type ImageModelProfile,
} from "@/lib/ai/openai-image-models";

type ImagePayload = {
  data?: Array<{
    b64_json?: string | null;
    url?: string | null;
    revised_prompt?: string | null;
  }>;
};

export class OpenAIImageGenerator implements ImageGenerator {
  readonly id = "openai" as const;
  private readonly client: OpenAI;
  private readonly apiKey: string;
  private readonly preferredModel: string | null;
  /** Last model that successfully generated (for diagnostics; never a secret). */
  lastUsedModel: string | null = null;

  constructor(apiKey: string, preferredModel?: string | null) {
    if (!apiKey) {
      throw new Error("OpenAIImageGenerator requires a non-empty API key.");
    }
    this.apiKey = apiKey;
    this.client = new OpenAI({ apiKey });
    this.preferredModel = preferredModel?.trim() || null;
  }

  async generate(
    request: ImageGenerationRequest,
  ): Promise<ImageGenerationResult> {
    const { wrapped: fullPrompt } = wrapManufacturablePrompt({
      prompt: request.prompt,
      style: request.style,
      hasSourceImage: Boolean(request.sourceImage),
      maxColors: request.maxColors,
    });
    if (request.sourceImage) {
      throw new Error(
        "Uploaded logos are not redrawn. Image edit is disabled for customer artwork.",
      );
    }
    const wantsEdit = false;
    const candidates = await resolveImageModelCandidates(
      this.client,
      this.apiKey,
      this.preferredModel,
    );

    const tried: string[] = [];
    let lastError: unknown;

    for (const model of candidates) {
      const profile = profileForImageModel(model);
      if (wantsEdit && !profile.supportsEdit) {
        // Skip DALL·E 3 for photo-edit; try next model.
        continue;
      }

      tried.push(model);
      const maxAttempts = studioConfig.limits.maxProviderRetries + 1;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const result = wantsEdit
            ? await this.edit(fullPrompt, request.sourceImage!, profile)
            : await this.create(fullPrompt, profile);
          this.lastUsedModel = profile.id;
          return result;
        } catch (err) {
          lastError = err;
          if (isModelMissingError(err)) {
            // Try next model in the chain.
            break;
          }
          if (attempt < maxAttempts && isRetryable(err)) {
            await sleep(250 * attempt);
            continue;
          }
          // Non-retryable, non-missing — stop the chain.
          throw err instanceof Error
            ? err
            : new Error("OpenAI image generation failed");
        }
      }
    }

    if (wantsEdit && tried.length === 0) {
      // Only edit-incapable models were candidates — fall back to generate-only.
      for (const model of candidates) {
        const profile = profileForImageModel(model);
        tried.push(model);
        try {
          const result = await this.create(
            `${fullPrompt}\n\n(Photo edit unavailable on this model; generate a manufacturable keychain from the description.)`,
            profile,
          );
          this.lastUsedModel = profile.id;
          return result;
        } catch (err) {
          lastError = err;
          if (isModelMissingError(err)) continue;
          throw err instanceof Error
            ? err
            : new Error("OpenAI image generation failed");
        }
      }
    }

    if (!lastError || isModelMissingError(lastError)) {
      throw new Error(
        noImageModelAvailableMessage(tried.length ? tried : candidates),
      );
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(noImageModelAvailableMessage(tried));
  }

  private async create(
    prompt: string,
    profile: ImageModelProfile,
  ): Promise<ImageGenerationResult> {
    const body: Record<string, unknown> = {
      model: profile.id,
      prompt,
      size: profile.size,
      n: 1,
    };
    if (profile.needsResponseFormat) {
      body.response_format = "b64_json";
    }
    // Transparent PNG so the pipeline keeps a true alpha cutout (no gray plate).
    if (profile.supportsTransparent) {
      body.background = "transparent";
      body.output_format = "png";
    }

    const result = (await this.client.images.generate(
      body as unknown as Parameters<OpenAI["images"]["generate"]>[0],
    )) as ImagePayload;

    return this.toResult(result, profile.id);
  }

  private async edit(
    prompt: string,
    source: { bytes: Uint8Array; mimeType: string },
    profile: ImageModelProfile,
  ): Promise<ImageGenerationResult> {
    const file = new File([Buffer.from(source.bytes)], "source.png", {
      type: source.mimeType || "image/png",
    });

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

    const result = (await this.client.images.edit(
      body as unknown as Parameters<OpenAI["images"]["edit"]>[0],
    )) as ImagePayload;

    return this.toResult(result, profile.id);
  }

  private async toResult(
    result: ImagePayload,
    model: string,
  ): Promise<ImageGenerationResult> {
    const first = result.data?.[0];
    if (!first) {
      throw new Error("OpenAI returned no image data");
    }

    let bytes: Uint8Array;
    if (first.b64_json) {
      bytes = Uint8Array.from(Buffer.from(first.b64_json, "base64"));
    } else if (first.url) {
      bytes = await fetchImageBytes(first.url);
    } else {
      throw new Error("OpenAI returned neither b64_json nor url image data");
    }

    return {
      bytes,
      mimeType: "image/png",
      model,
      provider: "openai",
      revisedPrompt: first.revised_prompt ?? undefined,
      estimatedCostCents: studioConfig.limits.estimatedCostCentsPerGeneration,
    };
  }
}

async function fetchImageBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download OpenAI image URL (${res.status})`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

function isRetryable(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: number }).status;
  return status === 429 || status === 500 || status === 502 || status === 503;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
