/**
 * Build a filled subject mask from RGBA artwork.
 * Handles opaque light-gray / off-white backgrounds (common AI outputs)
 * by flood-filling from corners, then filling interior holes so the
 * outer silhouette is one solid contour (text/banner stay inside).
 */

export type SubjectMaskResult = {
  /** 1 = subject, 0 = background */
  mask: Uint8Array;
  /** RGBA with background alpha cleared */
  rgba: Uint8Array;
  opaqueCount: number;
};

function isLightBackdrop(r: number, g: number, b: number): boolean {
  const min = Math.min(r, g, b);
  const max = Math.max(r, g, b);
  // Near-white OR flat light gray (AI often uses ~200–220 gray).
  return min >= 188 || (max - min < 22 && min >= 170);
}

function colorDist(
  r: number,
  g: number,
  b: number,
  tr: number,
  tg: number,
  tb: number,
): number {
  const dr = r - tr;
  const dg = g - tg;
  const db = b - tb;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Flood-fill light / matching corner backgrounds to transparent, then
 * mark remaining opaque pixels as subject and fill enclosed holes.
 */
export function buildFilledSubjectMask(
  rgba: Uint8Array,
  width: number,
  height: number,
  tolerance = 36,
): SubjectMaskResult {
  const out = new Uint8Array(rgba);
  const n = width * height;
  const visited = new Uint8Array(n);

  const seeds = [
    0,
    width - 1,
    (height - 1) * width,
    (height - 1) * width + (width - 1),
    // Mid-edge seeds help when corners are slightly different.
    (width / 2) | 0,
    ((height / 2) | 0) * width,
    ((height / 2) | 0) * width + (width - 1),
    (height - 1) * width + ((width / 2) | 0),
  ];

  for (const seed of seeds) {
    if (seed < 0 || seed >= n || visited[seed]) continue;
    const o = seed * 4;
    const a = out[o + 3] ?? 0;
    const r = out[o] ?? 0;
    const g = out[o + 1] ?? 0;
    const b = out[o + 2] ?? 0;
    // Already transparent counts as background.
    if (a < 32) {
      visited[seed] = 1;
      continue;
    }
    if (!isLightBackdrop(r, g, b)) continue;

    const stack = [seed];
    while (stack.length) {
      const i = stack.pop()!;
      if (visited[i]) continue;
      visited[i] = 1;
      const io = i * 4;
      const ia = out[io + 3] ?? 0;
      if (ia < 32) continue;
      const ir = out[io] ?? 0;
      const ig = out[io + 1] ?? 0;
      const ib = out[io + 2] ?? 0;
      if (colorDist(ir, ig, ib, r, g, b) > tolerance) continue;
      if (!isLightBackdrop(ir, ig, ib) && colorDist(ir, ig, ib, r, g, b) > tolerance * 0.65) {
        continue;
      }
      out[io + 3] = 0;
      const x = i % width;
      const y = (i / width) | 0;
      if (x > 0) stack.push(i - 1);
      if (x + 1 < width) stack.push(i + 1);
      if (y > 0) stack.push(i - width);
      if (y + 1 < height) stack.push(i + width);
    }
  }

  // Initial subject = opaque remaining
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    mask[i] = (out[i * 4 + 3] ?? 0) >= 128 ? 1 : 0;
  }

  // Fill enclosed holes (transparent not reachable from image edge)
  // so text/banner interiors stay inside one filled silhouette.
  const edgeReachable = new Uint8Array(n);
  const q: number[] = [];
  for (let x = 0; x < width; x++) {
    q.push(x, (height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    q.push(y * width, y * width + (width - 1));
  }
  while (q.length) {
    const i = q.pop()!;
    if (i < 0 || i >= n || edgeReachable[i]) continue;
    if (mask[i]) continue;
    edgeReachable[i] = 1;
    const x = i % width;
    const y = (i / width) | 0;
    if (x > 0) q.push(i - 1);
    if (x + 1 < width) q.push(i + 1);
    if (y > 0) q.push(i - width);
    if (y + 1 < height) q.push(i + width);
  }
  for (let i = 0; i < n; i++) {
    if (!mask[i] && !edgeReachable[i]) {
      mask[i] = 1;
      // Keep original RGB; mark opaque for mask consumers
      if ((out[i * 4 + 3] ?? 0) < 32) {
        // Interior hole — leave transparent in RGBA (text holes stay for color
        // layers) but filled in silhouette mask.
      }
    }
  }

  let opaqueCount = 0;
  for (let i = 0; i < n; i++) {
    if ((out[i * 4 + 3] ?? 0) >= 32) opaqueCount++;
  }

  return { mask, rgba: out, opaqueCount };
}
