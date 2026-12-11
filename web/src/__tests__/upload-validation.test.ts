import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import {
  isAllowedMime,
  sniffMimeType,
  validateDimensions,
  validateUploadBasics,
} from "@/lib/uploads/validate";
import { applyExifOrientation } from "@/lib/uploads/decode";
import { studioConfig } from "@/config/studio";

function makePng(width: number, height: number): Uint8Array {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    png.data[i * 4] = 15;
    png.data[i * 4 + 1] = 118;
    png.data[i * 4 + 2] = 110;
    png.data[i * 4 + 3] = 255;
  }
  return new Uint8Array(PNG.sync.write(png));
}

describe("upload validation", () => {
  it("accepts allowed mime types only", () => {
    expect(isAllowedMime("image/png")).toBe(true);
    expect(isAllowedMime("image/jpeg")).toBe(true);
    expect(isAllowedMime("image/webp")).toBe(true);
    expect(isAllowedMime("image/gif")).toBe(false);
    expect(isAllowedMime("application/pdf")).toBe(false);
  });

  it("sniffs PNG magic bytes", () => {
    const bytes = makePng(8, 8);
    expect(sniffMimeType(bytes)).toBe("image/png");
  });

  it("rejects empty and oversized files", () => {
    expect(validateUploadBasics(new Uint8Array()).ok).toBe(false);
    const huge = new Uint8Array(studioConfig.uploads.maxBytes + 1);
    huge[0] = 0x89;
    huge[1] = 0x50;
    huge[2] = 0x4e;
    huge[3] = 0x47;
    const result = validateUploadBasics(huge);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("too_large");
  });

  it("validates dimension bounds", () => {
    expect(validateDimensions(32, 32)?.code).toBe("dimensions");
    expect(validateDimensions(128, 128)).toBeNull();
    // Over max edge but under pixel budget → dimensions (not too_many_pixels).
    expect(validateDimensions(5000, 100)?.code).toBe("dimensions");
    expect(validateDimensions(5000, 5000)?.code).toBe("too_many_pixels");
  });

  it("applies EXIF orientation 6 (rotate 90 CW)", () => {
    // 2x1: left red, right blue → after orient 6 should be 1x2
    const rgba = new Uint8Array([
      255, 0, 0, 255, 0, 0, 255, 255,
    ]);
    const out = applyExifOrientation(rgba, 2, 1, 6);
    expect(out.width).toBe(1);
    expect(out.height).toBe(2);
  });
});
