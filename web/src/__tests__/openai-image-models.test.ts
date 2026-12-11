import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildImageModelChain,
  clearImageModelsCache,
  isModelMissingError,
  noImageModelAvailableMessage,
  profileForImageModel,
  resolveImageModelCandidates,
} from "@/lib/ai/openai-image-models";

describe("openai image model selection", () => {
  afterEach(() => {
    clearImageModelsCache();
    vi.unstubAllEnvs();
  });

  it("puts OPENAI_IMAGE_MODEL first in the chain", () => {
    vi.stubEnv("OPENAI_IMAGE_MODEL", "dall-e-3");
    expect(buildImageModelChain()[0]).toBe("dall-e-3");
    expect(buildImageModelChain()).toContain("gpt-image-1");
  });

  it("profiles DALL·E 3 vs GPT Image differently", () => {
    const dalle = profileForImageModel("dall-e-3");
    expect(dalle.supportsEdit).toBe(false);
    expect(dalle.needsResponseFormat).toBe(true);
    expect(dalle.supportsTransparent).toBe(false);

    const gpt = profileForImageModel("gpt-image-1");
    expect(gpt.supportsEdit).toBe(true);
    expect(gpt.needsResponseFormat).toBe(false);
  });

  it("filters candidates to models the key can list", async () => {
    const client = {
      models: {
        list: async () => ({
          async *[Symbol.asyncIterator]() {
            yield { id: "gpt-image-1-mini" };
            yield { id: "dall-e-3" };
            yield { id: "gpt-4o" };
          },
        }),
      },
    };
    const ids = await resolveImageModelCandidates(
      client as never,
      "sk-test-key-for-fingerprint-aaaa",
    );
    expect(ids[0]).toBe("gpt-image-1-mini");
    expect(ids).toContain("dall-e-3");
    expect(ids).not.toContain("gpt-image-1");
  });

  it("falls back to full chain when models.list fails", async () => {
    const client = {
      models: {
        list: async () => {
          throw new Error("forbidden");
        },
      },
    };
    const ids = await resolveImageModelCandidates(
      client as never,
      "sk-test-key-for-fingerprint-bbbb",
    );
    expect(ids[0]).toBe("gpt-image-1");
    expect(ids).toContain("dall-e-3");
  });

  it("detects model-missing API errors", () => {
    expect(
      isModelMissingError({
        status: 400,
        message: "The model 'gpt-image-1' does not exist.",
      }),
    ).toBe(true);
    expect(isModelMissingError({ status: 404, message: "not found" })).toBe(
      true,
    );
    expect(isModelMissingError({ status: 429, message: "rate limit" })).toBe(
      false,
    );
  });

  it("builds a plain-language no-model message", () => {
    const msg = noImageModelAvailableMessage(["gpt-image-1", "dall-e-3"]);
    expect(msg).toMatch(/OPENAI_IMAGE_MODEL/);
    expect(msg).toMatch(/OpenAI dashboard/);
    expect(msg).not.toMatch(/sk-/);
  });
});
