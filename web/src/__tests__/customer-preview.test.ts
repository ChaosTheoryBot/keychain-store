import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { customerPreviewAssetId } from "@/lib/studio/customer-preview";

describe("customerPreviewAssetId", () => {
  it("keeps the generated source asset after confirm bakes a plate", () => {
    expect(
      customerPreviewAssetId({
        approvedAssetId: "converted-plate",
        configuration: {
          sourceAssetId: "generated-design",
          latestAssetId: "generated-design",
          conversion: { convertedAssetId: "converted-plate" },
        },
      }),
    ).toBe("generated-design");
  });

  it("falls back to the latest generated asset before confirm", () => {
    expect(
      customerPreviewAssetId({
        approvedAssetId: null,
        configuration: { latestAssetId: "generated-design" },
      }),
    ).toBe("generated-design");
  });
});

describe("quantity and NFC preview", () => {
  it("shows the confirmed image instead of redrawing a plate", () => {
    const src = readFileSync(
      join(process.cwd(), "src/components/configure/configure-client.tsx"),
      "utf8",
    );
    expect(src).not.toMatch(/DesignPreview2d/);
    expect(src).toMatch(/Confirmed keychain design/);
    expect(src).not.toMatch(/Download image/);
  });
});
