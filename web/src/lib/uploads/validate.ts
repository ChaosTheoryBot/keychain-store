import { studioConfig } from "@/config/studio";

export type UploadValidationOk = {
  ok: true;
  mimeType: (typeof studioConfig.uploads.allowedMimeTypes)[number];
  byteSize: number;
  widthPx: number;
  heightPx: number;
  /** Orientation-corrected pixel buffer (RGBA). */
  rgba: Uint8Array;
  corrected: boolean;
};

export type UploadValidationErr = {
  ok: false;
  code:
    | "empty"
    | "too_large"
    | "unsupported_type"
    | "dimensions"
    | "too_many_pixels"
    | "decode_failed"
    | "header_invalid";
  message: string;
};

export type UploadValidationResult = UploadValidationOk | UploadValidationErr;

/**
 * Sniff mime from magic bytes only. Never trust declared mime / extension
 * when magic is absent or conflicts — callers must reject unknown bytes.
 */
export function sniffMimeType(
  bytes: Uint8Array,
  _filename?: string,
  _declared?: string | null,
): string | null {
  void _filename;
  void _declared;
  if (bytes.length >= 8) {
    // PNG
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return "image/png";
    }
    // JPEG
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    // WEBP (RIFF....WEBP)
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return "image/webp";
    }
  }

  return null;
}

export function isAllowedMime(
  mime: string,
): mime is (typeof studioConfig.uploads.allowedMimeTypes)[number] {
  return (studioConfig.uploads.allowedMimeTypes as readonly string[]).includes(
    mime,
  );
}

/**
 * Validate type + size before decoding. Orientation + dimensions checked after decode.
 */
export function validateUploadBasics(
  bytes: Uint8Array,
  opts?: { filename?: string; declaredMime?: string | null },
):
  | { ok: true; mimeType: (typeof studioConfig.uploads.allowedMimeTypes)[number] }
  | UploadValidationErr {
  if (!bytes.length) {
    return { ok: false, code: "empty", message: "File is empty." };
  }
  if (bytes.byteLength > studioConfig.uploads.maxBytes) {
    return {
      ok: false,
      code: "too_large",
      message: `File exceeds ${Math.floor(studioConfig.uploads.maxBytes / (1024 * 1024))} MB limit.`,
    };
  }

  const mime = sniffMimeType(bytes, opts?.filename, opts?.declaredMime);
  if (!mime || !isAllowedMime(mime)) {
    return {
      ok: false,
      code: "unsupported_type",
      message: "Only PNG, JPEG, and WebP images are allowed.",
    };
  }

  return { ok: true, mimeType: mime };
}

export function validateDimensions(
  width: number,
  height: number,
): UploadValidationErr | null {
  const { minWidthPx, minHeightPx, maxWidthPx, maxHeightPx, maxPixels } =
    studioConfig.uploads;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return {
      ok: false,
      code: "header_invalid",
      message: "Image header dimensions are invalid.",
    };
  }
  if (width * height > maxPixels) {
    return {
      ok: false,
      code: "too_many_pixels",
      message: `Image exceeds maximum pixel budget (${maxPixels.toLocaleString()} pixels).`,
    };
  }
  if (
    width < minWidthPx ||
    height < minHeightPx ||
    width > maxWidthPx ||
    height > maxHeightPx
  ) {
    return {
      ok: false,
      code: "dimensions",
      message: `Image dimensions must be between ${minWidthPx}×${minHeightPx} and ${maxWidthPx}×${maxHeightPx}px.`,
    };
  }
  return null;
}
