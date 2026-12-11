/**
 * Resolve which OpenAI image model a key can use.
 * Never logs the API key. Models list is cached in-process briefly.
 */

import type OpenAI from "openai";

/** Preference order when OPENAI_IMAGE_MODEL is unset. */
export const DEFAULT_IMAGE_MODEL_CHAIN = [
  "gpt-image-1",
  "gpt-image-1-mini",
  "gpt-image-1.5",
  "gpt-image-2.5-flare",
  "gpt-image-2.5-sunburst",
  "gpt-image-2",
  "dall-e-3",
] as const;

export type ImageModelId = (typeof DEFAULT_IMAGE_MODEL_CHAIN)[number] | string;

export type ImageModelProfile = {
  id: string;
  /** images.edit supported */
  supportsEdit: boolean;
  /** Must pass response_format: b64_json (DALL·E family). */
  needsResponseFormat: boolean;
  /** transparent background option (GPT Image family only). */
  supportsTransparent: boolean;
  size: "1024x1024";
};

const CACHE_TTL_MS = 10 * 60 * 1000;

type ModelsCache = {
  at: number;
  ids: Set<string> | null;
  /** Fingerprint of the key without storing the key (length + last4 hash). */
  keyFp: string;
};

let modelsCache: ModelsCache | null = null;

function keyFingerprint(apiKey: string): string {
  // Stable opaque fingerprint — never the key itself.
  const tail = apiKey.slice(-4);
  return `${apiKey.length}:${tail.length}:${tail.charCodeAt(0) || 0}`;
}

export function getConfiguredImageModel(): string | null {
  const raw = process.env.OPENAI_IMAGE_MODEL?.trim();
  return raw || null;
}

export function buildImageModelChain(preferred?: string | null): string[] {
  const configured = preferred?.trim() || getConfiguredImageModel();
  const chain: string[] = [];
  if (configured) chain.push(configured);
  for (const id of DEFAULT_IMAGE_MODEL_CHAIN) {
    if (!chain.includes(id)) chain.push(id);
  }
  return chain;
}

export function profileForImageModel(model: string): ImageModelProfile {
  const id = model.trim();
  const isDalle = /^dall-e-/i.test(id);
  const isGptImage = /^gpt-image/i.test(id) || id === "chatgpt-image-latest";
  return {
    id,
    // DALL·E 3 has no edit API; DALL·E 2 and GPT Image do.
    supportsEdit: !/^dall-e-3$/i.test(id),
    needsResponseFormat: isDalle,
    supportsTransparent: isGptImage && !/^gpt-image-1-mini$/i.test(id),
    size: "1024x1024",
  };
}

/**
 * List model ids available to this key (best-effort).
 * Returns null when the Models API is unavailable — callers should try the chain blindly.
 */
export async function listAvailableModelIds(
  client: OpenAI,
  apiKey: string,
): Promise<Set<string> | null> {
  const fp = keyFingerprint(apiKey);
  const now = Date.now();
  if (
    modelsCache &&
    modelsCache.keyFp === fp &&
    now - modelsCache.at < CACHE_TTL_MS
  ) {
    return modelsCache.ids;
  }

  try {
    const page = await client.models.list();
    const ids = new Set<string>();
    for await (const model of page) {
      if (model?.id) ids.add(model.id);
    }
    modelsCache = { at: now, ids, keyFp: fp };
    return ids;
  } catch {
    // Some project keys cannot list models — fall back to trying the chain.
    modelsCache = { at: now, ids: null, keyFp: fp };
    return null;
  }
}

/** Clear cache (tests only). */
export function clearImageModelsCache(): void {
  modelsCache = null;
}

/**
 * Pick the first preferred model the key can use.
 * When the models list is unavailable, returns the full chain for trial-and-error.
 */
export async function resolveImageModelCandidates(
  client: OpenAI,
  apiKey: string,
  preferred?: string | null,
): Promise<string[]> {
  const chain = buildImageModelChain(preferred);
  const available = await listAvailableModelIds(client, apiKey);
  if (!available) return chain;

  const matched = chain.filter((id) => available.has(id));
  if (matched.length > 0) return matched;

  // List worked but none of our ids appear (naming lag / restricted catalog).
  // Still try the chain so generate() can surface a clear API error.
  return chain;
}

export function noImageModelAvailableMessage(tried: string[]): string {
  const list = tried.length ? tried.join(", ") : DEFAULT_IMAGE_MODEL_CHAIN.join(", ");
  return (
    `No image model is available for this OpenAI key (tried: ${list}). ` +
    `In the OpenAI dashboard, enable an image model for this project/key ` +
    `(GPT Image may need organization verification), or set App Secret ` +
    `OPENAI_IMAGE_MODEL to a model your key can access ` +
    `(https://cursor.com/dashboard/apps/security/secrets), then try again.`
  );
}

export function isModelMissingError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: number }).status;
  const message = String((err as { message?: string }).message ?? "");
  if (status === 404) return true;
  return /does not exist|model_not_found|invalid_model|not available/i.test(
    message,
  );
}
