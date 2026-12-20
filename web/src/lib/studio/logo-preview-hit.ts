/**
 * Map a click on the color-assignment preview canvas to a logo pixel.
 * Works at 1x and when the canvas is zoomed and letterboxed.
 */

export type PreviewCanvasRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export function logoPreviewPixelFromClick(input: {
  clientX: number;
  clientY: number;
  rect: PreviewCanvasRect;
  width: number;
  height: number;
}): { x: number; y: number } | null {
  const { clientX, clientY, rect, width, height } = input;
  if (width <= 0 || height <= 0 || rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  const scale = Math.min(rect.width / width, rect.height / height);
  if (scale <= 0) return null;
  const drawW = width * scale;
  const drawH = height * scale;
  const offsetX = (rect.width - drawW) / 2;
  const offsetY = (rect.height - drawH) / 2;
  const localX = clientX - rect.left - offsetX;
  const localY = clientY - rect.top - offsetY;
  if (localX < 0 || localY < 0 || localX >= drawW || localY >= drawH) {
    return null;
  }
  return {
    x: Math.min(width - 1, Math.max(0, Math.floor(localX / scale))),
    y: Math.min(height - 1, Math.max(0, Math.floor(localY / scale))),
  };
}

export const LOGO_PREVIEW_MIN_ZOOM = 1;
export const LOGO_PREVIEW_MAX_ZOOM = 4;

export function clampLogoPreviewZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return LOGO_PREVIEW_MIN_ZOOM;
  return Math.min(
    LOGO_PREVIEW_MAX_ZOOM,
    Math.max(LOGO_PREVIEW_MIN_ZOOM, Math.round(zoom)),
  );
}
