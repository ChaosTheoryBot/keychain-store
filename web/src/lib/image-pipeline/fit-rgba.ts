import { resizeRgbaNearest } from "@/lib/preview/contour-margin";

/** Longest edge used for studio decode follow-up work on Cloudflare Workers. */
export const STUDIO_WORKING_MAX_EDGE = 1280;

export function fitRgbaToMaxEdge(
  rgba: Uint8Array,
  width: number,
  height: number,
  maxEdge: number = STUDIO_WORKING_MAX_EDGE,
): { rgba: Uint8Array; width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= maxEdge || width < 1 || height < 1) {
    return { rgba, width, height };
  }
  const scale = maxEdge / long;
  const nextW = Math.max(1, Math.round(width * scale));
  const nextH = Math.max(1, Math.round(height * scale));
  return {
    rgba: resizeRgbaNearest(rgba, width, height, nextW, nextH),
    width: nextW,
    height: nextH,
  };
}
