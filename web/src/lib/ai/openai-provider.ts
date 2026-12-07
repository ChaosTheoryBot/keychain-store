import OpenAI from "openai";
import type {
  ImageGenerationRequest,
  ImageGenerationResult,
  ImageGenerator,
} from "@/lib/ai/types";
import { studioConfig } from "@/config/studio";

function styleDirective(style: string): string {
  return (
    `Create a manufacturable keychain illustration in ${style} style. ` +
    `Clean silhouette, solid shapes, defined boundaries, limited flat colors, ` +
    `no photorealism, no tiny text, sufficient line thickness for 3D printing.`
  );
}

type ImagePayload = {
  data?: Array<{ b64_json?: string | null; revised_prompt?: string | null }>;
};

export class OpenAIImageGenerator implements ImageGenerator {
  readonly id = "openai" as const;
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(apiKey: string, model = "gpt-image-1") {
    if (!apiKey) {
      throw new Error("OpenAIImageGenerator requires a non-empty API key.");
    }
    this.client = new OpenAI({ apiKey });
    this.model = model;
  }

  async generate(
    request: ImageGenerationRequest,
  ): Promise<ImageGenerationResult> {
    const fullPrompt = `${styleDirective(request.style)}\n\nUser request: ${request.prompt}`;

    let lastError: unknown;
    const maxAttempts = studioConfig.limits.maxProviderRetries + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (request.sourceImage) {
          return await this.edit(fullPrompt, request.sourceImage);
        }
        return await this.create(fullPrompt);
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts && isRetryable(err)) {
          await sleep(250 * attempt);
          continue;
        }
        break;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("OpenAI image generation failed");
  }

  private async create(prompt: string): Promise<ImageGenerationResult> {
    const result = (await this.client.images.generate({
      model: this.model,
      prompt,
      size: "1024x1024",
    })) as ImagePayload;

    const first = result.data?.[0];
    const b64 = first?.b64_json;
    if (!b64) {
      throw new Error("OpenAI returned no image data");
    }

    return {
      bytes: Uint8Array.from(Buffer.from(b64, "base64")),
      mimeType: "image/png",
      model: this.model,
      provider: "openai",
      revisedPrompt: first.revised_prompt ?? undefined,
      estimatedCostCents: studioConfig.limits.estimatedCostCentsPerGeneration,
    };
  }

  private async edit(
    prompt: string,
    source: { bytes: Uint8Array; mimeType: string },
  ): Promise<ImageGenerationResult> {
    const file = new File([Buffer.from(source.bytes)], "source.png", {
      type: source.mimeType || "image/png",
    });

    const result = (await this.client.images.edit({
      model: this.model,
      image: file,
      prompt,
      size: "1024x1024",
    })) as ImagePayload;

    const first = result.data?.[0];
    const b64 = first?.b64_json;
    if (!b64) {
      throw new Error("OpenAI edit returned no image data");
    }

    return {
      bytes: Uint8Array.from(Buffer.from(b64, "base64")),
      mimeType: "image/png",
      model: this.model,
      provider: "openai",
      revisedPrompt: first.revised_prompt ?? undefined,
      estimatedCostCents: studioConfig.limits.estimatedCostCentsPerGeneration,
    };
  }
}

function isRetryable(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: number }).status;
  return status === 429 || status === 500 || status === 502 || status === 503;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
