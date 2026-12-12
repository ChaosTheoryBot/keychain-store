import { afterEach, describe, expect, it, vi } from "vitest";
import { clearImageModelsCache } from "@/lib/ai/openai-image-models";

vi.mock("openai", () => {
  class MockOpenAI {
    images = {
      generate: vi.fn(),
      edit: vi.fn(),
    };
    models = {
      list: vi.fn(async () => ({
        async *[Symbol.asyncIterator]() {
          // Empty catalog → try full chain
        },
      })),
    };
    constructor(_opts: { apiKey: string }) {}
  }
  return { default: MockOpenAI };
});

describe("OpenAIImageGenerator model fallback", () => {
  afterEach(() => {
    clearImageModelsCache();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("skips missing gpt-image-1 and succeeds on dall-e-3 b64", async () => {
    const { OpenAIImageGenerator } = await import("@/lib/ai/openai-provider");
    const OpenAI = (await import("openai")).default;
    const gen = new OpenAIImageGenerator("sk-test-key-for-fingerprint-cccc");
    // Access the private client via the constructed mock instance
    const client = (gen as unknown as { client: InstanceType<typeof OpenAI> })
      .client;

    vi.mocked(client.images.generate)
      .mockRejectedValueOnce({
        status: 400,
        message: "The model 'gpt-image-1' does not exist.",
      })
      .mockRejectedValueOnce({
        status: 400,
        message: "The model 'gpt-image-1-mini' does not exist.",
      })
      .mockRejectedValueOnce({
        status: 400,
        message: "The model 'gpt-image-1.5' does not exist.",
      })
      .mockRejectedValueOnce({
        status: 400,
        message: "The model 'gpt-image-2.5-flare' does not exist.",
      })
      .mockRejectedValueOnce({
        status: 400,
        message: "The model 'gpt-image-2.5-sunburst' does not exist.",
      })
      .mockRejectedValueOnce({
        status: 400,
        message: "The model 'gpt-image-2' does not exist.",
      })
      .mockResolvedValueOnce({
        data: [
          {
            b64_json: Buffer.from("fakepng").toString("base64"),
            revised_prompt: "ok",
          },
        ],
      } as never);

    const result = await gen.generate({
      prompt: "a blue keychain whale",
      style: "Clean logo",
      requestId: "test-1",
    });

    expect(result.model).toBe("dall-e-3");
    expect(result.bytes.length).toBeGreaterThan(0);
    expect(gen.lastUsedModel).toBe("dall-e-3");
    const lastCall = vi.mocked(client.images.generate).mock.calls.at(-1)?.[0] as {
      model?: string;
      response_format?: string;
    };
    expect(lastCall.model).toBe("dall-e-3");
    expect(lastCall.response_format).toBe("b64_json");
  });

  it("throws plain-language error when no model works", async () => {
    const { OpenAIImageGenerator } = await import("@/lib/ai/openai-provider");
    const OpenAI = (await import("openai")).default;
    const gen = new OpenAIImageGenerator("sk-test-key-for-fingerprint-dddd");
    const client = (gen as unknown as { client: InstanceType<typeof OpenAI> })
      .client;

    vi.mocked(client.images.generate).mockRejectedValue({
      status: 400,
      message: "The model does not exist.",
    });

    await expect(
      gen.generate({
        prompt: "a blue keychain whale",
        style: "Minimal line",
        requestId: "test-2",
      }),
    ).rejects.toThrow(/OPENAI_IMAGE_MODEL/);
  });
});
