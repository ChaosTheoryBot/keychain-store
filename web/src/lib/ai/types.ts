import type { StudioStyle } from "@/config/studio";

export type ImageGenerationRequest = {
  prompt: string;
  style: StudioStyle;
  /** Optional AMS color budget for prompt wrapping (default 4). */
  maxColors?: number;
  /** Owner-stocked colors the model may use. Empty falls back to the store list. */
  allowedColors?: { name: string; hex: string }[];
  /** Optional source image bytes (logo restyle / edit path). */
  sourceImage?: {
    bytes: Uint8Array;
    mimeType: string;
  };
  /** Request id for logging / retries — never an API key. */
  requestId: string;
};

export type ImageGenerationResult = {
  /** PNG bytes of the generated image. */
  bytes: Uint8Array;
  mimeType: "image/png";
  model: string;
  provider: "openai" | "dev_only_mock";
  revisedPrompt?: string;
  /** Estimated cost in USD cents for usage / spend-cap tracking. */
  estimatedCostCents: number;
};

/**
 * Server-side image generation interface.
 * Real OpenAI implementation vs clearly labeled DEV_ONLY mock.
 */
export interface ImageGenerator {
  readonly id: "openai" | "dev_only_mock";
  generate(request: ImageGenerationRequest): Promise<ImageGenerationResult>;
}
