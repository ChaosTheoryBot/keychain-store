import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import exifr from "exifr";
import { studioConfig } from "@/config/studio";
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
 * Read width/height from image headers without fully decoding pixel data.
 * Used to reject decompression bombs before allocating large RGBA buffers.
 */
export function readImageHeaderDimensions(
  bytes: Uint8Array,
  mimeType: string,
): { width: number; height: number } | null {
  if (mimeType === "image/png") {
    return readPngIhdr(bytes);
  }
  if (mimeType === "image/jpeg") {
    return readJpegSof(bytes);
  }
  if (mimeType === "image/webp") {
    return readWebpDimensions(bytes);
  }
  return null;
}

function readPngIhdr(bytes: Uint8Array): { width: number; height: number } | null {
  // signature (8) + length (4) + "IHDR" (4) + width/height (8)
  if (bytes.length < 24) return null;
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }
  if (
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return { width, height };
}

function readJpegSof(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1]!;
    // Soften stuffed 0xFF
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    // SOF0–SOF3, SOF5–SOF7, SOF9–SOF11, SOF13–SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (isSof) {
      if (i + 8 >= bytes.length) return null;
      const height = (bytes[i + 5]! << 8) | bytes[i + 6]!;
      const width = (bytes[i + 7]! << 8) | bytes[i + 8]!;
      return { width, height };
    }
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

function readWebpDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  if (
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 ||
    bytes[9] !== 0x45 ||
    bytes[10] !== 0x42 ||
    bytes[11] !== 0x50
  ) {
    return null;
  }
  // VP8X extended
  if (
    bytes[12] === 0x56 &&
    bytes[13] === 0x50 &&
    bytes[14] === 0x38 &&
    bytes[15] === 0x58 &&
    bytes.length >= 30
  ) {
    const width =
      1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    const height =
      1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    return { width, height };
  }
  // VP8 lossy
  if (
    bytes[12] === 0x56 &&
    bytes[13] === 0x50 &&
    bytes[14] === 0x38 &&
    bytes[15] === 0x20 &&
    bytes.length >= 30
  ) {
    const width = (bytes[26]! | (bytes[27]! << 8)) & 0x3fff;
    const height = (bytes[28]! | (bytes[29]! << 8)) & 0x3fff;
    return { width, height };
  }
  // VP8L lossless
  if (
    bytes[12] === 0x56 &&
    bytes[13] === 0x50 &&
    bytes[14] === 0x38 &&
    bytes[15] === 0x4c &&
    bytes.length >= 25
  ) {
    const b0 = bytes[21]!;
    const b1 = bytes[22]!;
    const b2 = bytes[23]!;
    const b3 = bytes[24]!;
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height =
      1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return { width, height };
  }
  return null;
}

/**
 * Decode upload bytes, fix EXIF orientation for JPEG, validate dimensions.
 * Header dimensions + pixel budget are checked before full decode.
 */
export async function decodeAndValidateUpload(
  bytes: Uint8Array,
  opts?: { filename?: string; declaredMime?: string | null },
): Promise<UploadValidationResult> {
  const basics = validateUploadBasics(bytes, opts);
  if (!basics.ok) return basics;

  const header = readImageHeaderDimensions(bytes, basics.mimeType);
  if (!header) {
    return {
      ok: false,
      code: "header_invalid",
      message: "Could not read image dimensions from file headers.",
    };
  }
  const headerErr = validateDimensions(header.width, header.height);
  if (headerErr) return headerErr;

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
    // Cap decoder memory roughly to maxPixels * 4 bytes (+ overhead).
    const maxMemoryUsageInMB = Math.max(
      32,
      Math.ceil((studioConfig.uploads.maxPixels * 4) / (1024 * 1024)) + 16,
    );
    const raw = jpeg.decode(Buffer.from(bytes), {
      useTArray: true,
      maxMemoryUsageInMB,
    });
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
