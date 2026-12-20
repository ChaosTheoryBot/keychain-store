import { describe, expect, it } from "vitest";
import {
  composeCustomerPrompt,
  promptMeetsMinimum,
} from "@/lib/studio/customer-flow";
import { fitRgbaToMaxEdge } from "@/lib/image-pipeline/fit-rgba";
import { buildMaskReviewPayload } from "@/lib/studio/logo-artwork";
import { readStudioJson } from "@/lib/studio/read-json";

describe("customer studio prompt flow", () => {
  it("starts from the prompt and appends later changes", () => {
    expect(composeCustomerPrompt("  navy rocket  ")).toBe("navy rocket");
    expect(composeCustomerPrompt("navy rocket", "make it red")).toBe(
      "navy rocket\n\nChanges: make it red",
    );
    expect(promptMeetsMinimum("ab")).toBe(false);
    expect(promptMeetsMinimum("abc")).toBe(true);
  });
});

describe("studio generate memory guards", () => {
  it("downscales oversized rasters before pipeline work", () => {
    const width = 2000;
    const height = 1000;
    const rgba = new Uint8Array(width * height * 4);
    const fitted = fitRgbaToMaxEdge(rgba, width, height, 1280);
    expect(fitted.width).toBe(1280);
    expect(fitted.height).toBe(640);
  });

  it("does not encode mask review images unless review is required", () => {
    const width = 32;
    const height = 32;
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const edge = i < width || i >= width * (height - 1);
      rgba[i * 4] = edge ? 255 : 20;
      rgba[i * 4 + 1] = edge ? 255 : 20;
      rgba[i * 4 + 2] = edge ? 255 : 20;
      rgba[i * 4 + 3] = 255;
    }
    const payload = buildMaskReviewPayload({ rgba, width, height });
    if (!payload.required) {
      expect(payload.originalDataUrl).toBeNull();
      expect(payload.overlayDataUrl).toBeNull();
      expect(payload.maskDataUrl).toBeNull();
    }
  });

  it("turns a non-JSON worker error into a readable generate message", async () => {
    const res = new Response("Worker exceeded memory limit.", { status: 503 });
    const data = await readStudioJson(res);
    expect(String(data.error)).toMatch(/memory/i);
  });
});
