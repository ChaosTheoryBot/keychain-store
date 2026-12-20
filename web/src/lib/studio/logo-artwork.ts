import type { SupabaseClient } from "@supabase/supabase-js";
import { PNG } from "pngjs";
import { studioConfig } from "@/config/studio";
import {
  analyzeBackgroundRemoval,
  applyForegroundMask,
  maskFromPngRgba,
} from "@/lib/image-pipeline/background-mask";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import { encodePng } from "@/lib/uploads/decode";

export function encodeMaskPng(
  mask: Uint8Array,
  width: number,
  height: number,
): Buffer {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i] ? 255 : 0;
    const o = i * 4;
    rgba[o] = v;
    rgba[o + 1] = v;
    rgba[o + 2] = v;
    rgba[o + 3] = 255;
  }
  return encodePng(rgba, width, height);
}

export function encodeOverlayPng(
  rgba: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
): Buffer {
  const out = new Uint8Array(rgba);
  for (let i = 0; i < mask.length; i++) {
    const o = i * 4;
    if (!mask[i]) {
      out[o] = Math.round((out[o] ?? 0) * 0.35 + 180);
      out[o + 1] = Math.round((out[o + 1] ?? 0) * 0.35);
      out[o + 2] = Math.round((out[o + 2] ?? 0) * 0.35);
      out[o + 3] = 255;
    } else {
      out[o + 3] = 255;
    }
  }
  return encodePng(out, width, height);
}

export type MaskReviewPayload = {
  required: boolean;
  reviewed: boolean;
  reasons: string[];
  originalDataUrl: string | null;
  overlayDataUrl: string | null;
  maskDataUrl: string | null;
  width: number;
  height: number;
};

export function dataUrlFromPng(png: Buffer): string {
  return `data:image/png;base64,${png.toString("base64")}`;
}

export function pngFromDataUrl(dataUrl: string): PNG | null {
  const trimmed = dataUrl.trim();
  const comma = trimmed.indexOf(",");
  const b64 = comma >= 0 ? trimmed.slice(comma + 1) : trimmed;
  if (b64.length < 16 || b64.length > 14_000_000) return null;
  try {
    return PNG.sync.read(Buffer.from(b64, "base64"));
  } catch {
    return null;
  }
}

export function buildMaskReviewPayload(opts: {
  rgba: Uint8Array;
  width: number;
  height: number;
  reviewed?: boolean;
}): MaskReviewPayload {
  const analysis = analyzeBackgroundRemoval(opts.rgba, opts.width, opts.height);
  const required = analysis.ambiguous && !opts.reviewed;
  // Encoding three full-size PNG data URLs on every generate blew the
  // Cloudflare Worker 128 MB isolate. Only build review images when needed.
  if (!required) {
    return {
      required: false,
      reviewed: Boolean(opts.reviewed),
      reasons: analysis.reasons,
      originalDataUrl: null,
      overlayDataUrl: null,
      maskDataUrl: null,
      width: opts.width,
      height: opts.height,
    };
  }
  const originalPng = (() => {
    const png = new PNG({ width: opts.width, height: opts.height, colorType: 6 });
    png.data = Buffer.from(opts.rgba);
    return PNG.sync.write(png);
  })();
  return {
    required: true,
    reviewed: Boolean(opts.reviewed),
    reasons: analysis.reasons,
    originalDataUrl: dataUrlFromPng(originalPng),
    overlayDataUrl: dataUrlFromPng(
      encodeOverlayPng(opts.rgba, analysis.mask, opts.width, opts.height),
    ),
    maskDataUrl: dataUrlFromPng(
      encodeMaskPng(analysis.mask, opts.width, opts.height),
    ),
    width: opts.width,
    height: opts.height,
  };
}

export async function downloadPng(
  supabase: SupabaseClient,
  bucket: string,
  path: string,
): Promise<PNG | null> {
  const { data, error } = await supabase.storage.from(bucket).download(path);
  if (error || !data) return null;
  try {
    return PNG.sync.read(Buffer.from(await data.arrayBuffer()));
  } catch {
    return null;
  }
}

export async function loadMaskFromConfig(
  supabase: SupabaseClient,
  config: Record<string, unknown>,
): Promise<Uint8Array | null> {
  const assetId =
    typeof config.foregroundMaskAssetId === "string"
      ? config.foregroundMaskAssetId
      : null;
  if (!assetId) return null;
  const { data: asset } = await supabase
    .from("uploaded_assets")
    .select("storage_bucket, storage_path, width_px, height_px")
    .eq("id", assetId)
    .maybeSingle();
  if (!asset?.storage_path) return null;
  const png = await downloadPng(
    supabase,
    (asset.storage_bucket as string) || studioConfig.storage.outputsBucket,
    asset.storage_path as string,
  );
  if (!png) return null;
  return maskFromPngRgba(Uint8Array.from(png.data), png.width, png.height);
}

export function prepareDesignArtwork(opts: {
  rgba: Uint8Array;
  width: number;
  height: number;
  preserveOriginalPixels: boolean;
  foregroundMask?: Uint8Array | null;
}) {
  return prepareManufacturableArtwork({
    rgba: opts.rgba,
    width: opts.width,
    height: opts.height,
    maxColors: AMS_MAX_FILAMENT_COLORS,
    inventory: DEFAULT_FILAMENT_INVENTORY,
    removeBackground: true,
    preserveOriginalPixels: opts.preserveOriginalPixels,
    foregroundMask: opts.foregroundMask,
  });
}

export function applyStoredOrProposedMask(
  rgba: Uint8Array,
  width: number,
  height: number,
  mask: Uint8Array | null,
): Uint8Array {
  if (mask && mask.length === width * height) {
    return applyForegroundMask(rgba, mask, width, height);
  }
  return analyzeBackgroundRemoval(rgba, width, height).rgba;
}
