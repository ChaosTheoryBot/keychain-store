/** Composite a transparent PNG onto a checkerboard for vision inspection. */

import { PNG } from "pngjs";

export function compositeOnCheckerboard(
  rgba: Uint8Array | Buffer,
  width: number,
  height: number,
  cell = 12,
): Buffer {
  const out = new PNG({ width, height, colorType: 6 });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = rgba[i + 3] ?? 0;
      const light = ((x / cell) | 0) % 2 === ((y / cell) | 0) % 2;
      const bg = light ? 220 : 180;
      if (a < 8) {
        out.data[i] = bg;
        out.data[i + 1] = bg;
        out.data[i + 2] = bg;
        out.data[i + 3] = 255;
        continue;
      }
      const t = a / 255;
      out.data[i] = Math.round((rgba[i] ?? 0) * t + bg * (1 - t));
      out.data[i + 1] = Math.round((rgba[i + 1] ?? 0) * t + bg * (1 - t));
      out.data[i + 2] = Math.round((rgba[i + 2] ?? 0) * t + bg * (1 - t));
      out.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(out);
}

/** Solid white mask preview (plate = white, rest = dark gray). */
export function maskPreviewPng(
  rgba: Uint8Array | Buffer,
  width: number,
  height: number,
): Buffer {
  const out = new PNG({ width, height, colorType: 6 });
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = rgba[o + 3] ?? 0;
    const on = a > 200;
    out.data[o] = on ? 255 : 40;
    out.data[o + 1] = on ? 255 : 40;
    out.data[o + 2] = on ? 255 : 40;
    out.data[o + 3] = 255;
  }
  return PNG.sync.write(out);
}
