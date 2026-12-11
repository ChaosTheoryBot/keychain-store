/**
 * Image generator factory.
 *
 * Production: OPENAI_API_KEY required → OpenAIImageGenerator.
 * Dev only: no key + ALLOW_DEV_ONLY_MOCKS=true + NODE_ENV !== production
 *           → DevOnlyMockImageGenerator (clearly labeled).
 * Never invents keys. Never enables the mock in production mode.
 */

import { DevOnlyMockImageGenerator } from "@/lib/ai/dev-only-mock";
import { OpenAIImageGenerator } from "@/lib/ai/openai-provider";
import type { ImageGenerator } from "@/lib/ai/types";
import { isDevOnlyMocksAllowed } from "@/lib/env";

export type ImageGeneratorResolution =
  | { ok: true; generator: ImageGenerator }
  | {
      ok: false;
      reason: "missing_openai_key" | "mock_blocked_in_production";
      message: string;
    };

export function getOpenAIApiKey(): string | null {
  const key = process.env.OPENAI_API_KEY?.trim();
  return key ? key : null;
}

export function resolveImageGenerator(): ImageGeneratorResolution {
  const apiKey = getOpenAIApiKey();

  if (apiKey) {
    const preferred = process.env.OPENAI_IMAGE_MODEL?.trim() || null;
    return { ok: true, generator: new OpenAIImageGenerator(apiKey, preferred) };
  }

  if (process.env.NODE_ENV === "production") {
    return {
      ok: false,
      reason: "mock_blocked_in_production",
      message:
        "AI image generation needs OPENAI_API_KEY. Add it under Apps → App Secrets (https://cursor.com/dashboard/apps/security/secrets), then try Generate again — no republish needed.",
    };
  }

  if (!isDevOnlyMocksAllowed()) {
    return {
      ok: false,
      reason: "missing_openai_key",
      message:
        "OPENAI_API_KEY is not set. Add it in Apps → App Secrets for the live app, or for local dev only set ALLOW_DEV_ONLY_MOCKS=true to use the labeled DEV_ONLY mock.",
    };
  }

  return { ok: true, generator: new DevOnlyMockImageGenerator() };
}
