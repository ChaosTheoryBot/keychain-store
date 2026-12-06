import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import exifr from "exifr";
import {
  validateDimensions,
  validateUploadBasics,
  type UploadValidationResult,
} from "@/lib/uploads/validate";

export type DecodedImage = {
  width: number;
  height: number;
  rgba: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  orientationCorrected: boolean;
};

/**
 * Decode upload bytes, fix EXIF orientation for JPEG, validate dimensions.
 * WebP is accepted at the type/size gate; full decode may fall back when
 * a runtime decoder is unavailable (Workers) — callers should treat decode
 * failure as validation error.
 */
export async function decodeAndValidateUpload(
  bytes: Uint8Array,
  opts?: { filename?: string; declaredMime?: string | null },
): Promise<UploadValidationResult> {
  const basics = validateUploadBasics(bytes, opts);
  if (!basics.ok) return basics;

  try {
    const decoded = await decodeImage(bytes, basics.mimeType);
    const dimErr = validateDimensions(decoded.width, decoded.height);
    if (dimErr) return dimErr;

    return {
      ok: true,
      mimeType: basics.mimeType,
      byteSize: bytes.byteLength,
      widthPx: decoded.width,
      heightPx: decoded.height,
      rgba: decoded.rgba,
      corrected: decoded.orientationCorrected,
    };
  } catch {
    return {
      ok: false,
      code: "decode_failed",
      message: "Could not decode image. Try a different PNG or JPEG.",
    };
  }
}

async function decodeImage(
  bytes: Uint8Array,
  mimeType: string,
): Promise<DecodedImage> {
  if (mimeType === "image/png") {
    const png = PNG.sync.read(Buffer.from(bytes));
    return {
      width: png.width,
      height: png.height,
      rgba: new Uint8Array(png.data),
      mimeType: "image/png",
      orientationCorrected: false,
    };
  }

  if (mimeType === "image/jpeg") {
    const orientation =
      (await exifr.orientation(Buffer.from(bytes)).catch(() => 1)) ?? 1;
    const raw = jpeg.decode(Buffer.from(bytes), { useTArray: true });
    if (!raw?.data) throw new Error("JPEG decode failed");
    const applied = applyExifOrientation(
      new Uint8Array(raw.data),
      raw.width,
      raw.height,
      orientation,
    );
    return {
      width: applied.width,
      height: applied.height,
      rgba: applied.rgba,
      mimeType: "image/jpeg",
      orientationCorrected: orientation !== 1,
    };
  }

  if (mimeType === "image/webp") {
    // Prefer runtime ImageDecoder when available (Node 22+ / browsers).
    if (typeof ImageDecoder !== "undefined") {
      const decoder = new ImageDecoder({
        data: bytes,
        type: "image/webp",
      });
      const { image } = await decoder.decode();
      const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("No 2d context");
      ctx.drawImage(image, 0, 0);
      const data = ctx.getImageData(0, 0, image.displayWidth, image.displayHeight);
      return {
        width: image.displayWidth,
        height: image.displayHeight,
        rgba: new Uint8Array(data.data.buffer),
        mimeType: "image/webp",
        orientationCorrected: false,
      };
    }
    throw new Error("WebP decode unavailable in this runtime");
  }

  throw new Error(`Unsupported mime ${mimeType}`);
}

/** Apply EXIF orientation 1–8 to RGBA buffer. */
export function applyExifOrientation(
  rgba: Uint8Array,
  width: number,
  height: number,
  orientation: number,
): { rgba: Uint8Array; width: number; height: number } {
  if (orientation === 1 || orientation < 1 || orientation > 8) {
    return { rgba, width, height };
  }

  const src = rgba;
  const get = (x: number, y: number): [number, number, number, number] => {
    const i = (y * width + x) * 4;
    return [src[i]!, src[i + 1]!, src[i + 2]!, src[i + 3]!];
  };

  let outW = width;
  let outH = height;
  if (orientation >= 5) {
    outW = height;
    outH = width;
  }

  const out = new Uint8Array(outW * outH * 4);
  const set = (x: number, y: number, px: [number, number, number, number]) => {
    const i = (y * outW + x) * 4;
    out[i] = px[0];
    out[i + 1] = px[1];
    out[i + 2] = px[2];
    out[i + 3] = px[3];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = get(x, y);
      switch (orientation) {
        case 2:
          set(width - 1 - x, y, px);
          break;
        case 3:
          set(width - 1 - x, height - 1 - y, px);
          break;
        case 4:
          set(x, height - 1 - y, px);
          break;
        case 5:
          set(y, x, px);
          break;
        case 6:
          set(height - 1 - y, x, px);
          break;
        case 7:
          set(height - 1 - y, width - 1 - x, px);
          break;
        case 8:
          set(y, width - 1 - x, px);
          break;
        default:
          set(x, y, px);
      }
    }
  }

  return { rgba: out, width: outW, height: outH };
}

export function encodePng(rgba: Uint8Array, width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba);
  return PNG.sync.write(png);
}
