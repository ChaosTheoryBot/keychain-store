/**
 * Detect and delete trademark signs that are too small to print.
 * Removes ®, ©, and ™ whether they were typed or drawn as tiny logo details.
 * Words and the main graphic stay in place.
 */

const MIN_ALPHA = 32;

export type TrademarkRemovalResult = {
  rgba: Uint8Array;
  removed: boolean;
  markCount: number;
};

type Component = {
  id: number;
  pixels: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
  holes: number;
  circularity: number;
};

function isInk(rgba: Uint8Array, index: number): boolean {
  return (rgba[index * 4 + 3] ?? 0) >= MIN_ALPHA;
}

function collectComponents(
  rgba: Uint8Array,
  width: number,
  height: number,
): { labels: Int32Array; components: Component[] } {
  const n = width * height;
  const labels = new Int32Array(n);
  labels.fill(-1);
  const components: Component[] = [];
  const stack: number[] = [];

  for (let start = 0; start < n; start++) {
    if (!isInk(rgba, start) || labels[start] !== -1) continue;
    const id = components.length;
    const pixels: number[] = [];
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    stack.push(start);
    labels[start] = id;
    while (stack.length) {
      const i = stack.pop()!;
      pixels.push(i);
      const x = i % width;
      const y = (i / width) | 0;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      const neighbors = [i - 1, i + 1, i - width, i + width];
      if (x === 0) neighbors[0] = -1;
      if (x === width - 1) neighbors[1] = -1;
      for (const next of neighbors) {
        if (next < 0 || next >= n || labels[next] !== -1 || !isInk(rgba, next)) {
          continue;
        }
        labels[next] = id;
        stack.push(next);
      }
    }
    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    components.push({
      id,
      pixels,
      minX,
      minY,
      maxX,
      maxY,
      area: pixels.length,
      holes: countHoles(labels, id, width, height, minX, minY, maxX, maxY),
      circularity: pixels.length / Math.max(1, boxW * boxH),
    });
  }
  return { labels, components };
}

function countHoles(
  labels: Int32Array,
  id: number,
  width: number,
  height: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): number {
  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const seen = new Uint8Array(boxW * boxH);
  let holes = 0;
  const stack: number[] = [];

  const idx = (x: number, y: number) => (y - minY) * boxW + (x - minX);

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (x !== minX && x !== maxX && y !== minY && y !== maxY) continue;
      const local = idx(x, y);
      if (seen[local] || labels[y * width + x] === id) continue;
      seen[local] = 1;
      stack.push(x, y);
    }
  }
  while (stack.length) {
    const y = stack.pop()!;
    const x = stack.pop()!;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < minX || ny < minY || nx > maxX || ny > maxY) continue;
      const local = idx(nx, ny);
      if (seen[local] || labels[ny * width + nx] === id) continue;
      seen[local] = 1;
      stack.push(nx, ny);
    }
  }

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const local = idx(x, y);
      if (seen[local] || labels[y * width + x] === id) continue;
      holes++;
      seen[local] = 1;
      stack.push(x, y);
      while (stack.length) {
        const cy = stack.pop()!;
        const cx = stack.pop()!;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < minX || ny < minY || nx > maxX || ny > maxY) continue;
          const next = idx(nx, ny);
          if (seen[next] || labels[ny * width + nx] === id) continue;
          seen[next] = 1;
          stack.push(nx, ny);
        }
      }
    }
  }
  return holes;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function looksLikeRegisteredOrCopyright(component: Component): boolean {
  const boxW = component.maxX - component.minX + 1;
  const boxH = component.maxY - component.minY + 1;
  const aspect = boxW / Math.max(1, boxH);
  if (aspect < 0.72 || aspect > 1.38) return false;
  if (component.circularity < 0.38 || component.circularity > 0.92) return false;
  return component.holes >= 1;
}

function overlapsVertically(a: Component, b: Component): boolean {
  return a.minY <= b.maxY && b.minY <= a.maxY;
}

/**
 * Delete tiny ® / © / ™ marks. Larger logo letters and graphics stay.
 */
export function removeTrademarkMarks(
  rgba: Uint8Array,
  width: number,
  height: number,
): TrademarkRemovalResult {
  const { components } = collectComponents(rgba, width, height);
  if (components.length === 0) {
    return { rgba, removed: false, markCount: 0 };
  }

  const minSide = Math.min(width, height);
  const letterLike = components.filter((component) => {
    const boxH = component.maxY - component.minY + 1;
    return component.area >= Math.max(18, width * height * 0.0012) && boxH >= 8;
  });
  const letterHeight = median(
    letterLike.map((component) => component.maxY - component.minY + 1),
  );
  const letterArea = median(letterLike.map((component) => component.area));
  const maxMarkHeight = Math.max(
    7,
    Math.round(letterHeight > 0 ? letterHeight * 0.55 : minSide * 0.16),
  );
  const maxMarkArea = Math.max(
    24,
    Math.round(letterArea > 0 ? letterArea * 0.42 : width * height * 0.012),
  );

  const doomed = new Set<number>();

  for (const component of components) {
    const boxH = component.maxY - component.minY + 1;
    const boxW = component.maxX - component.minX + 1;
    if (boxH > maxMarkHeight || boxW > maxMarkHeight * 1.8) continue;
    if (component.area > maxMarkArea) continue;
    if (looksLikeRegisteredOrCopyright(component)) {
      doomed.add(component.id);
      for (const inner of components) {
        if (inner.id === component.id) continue;
        if (
          inner.minX >= component.minX &&
          inner.maxX <= component.maxX &&
          inner.minY >= component.minY &&
          inner.maxY <= component.maxY
        ) {
          doomed.add(inner.id);
        }
      }
    }
  }

  const remaining = components.filter((component) => !doomed.has(component.id));
  const words = remaining.filter((component) => {
    const boxH = component.maxY - component.minY + 1;
    return letterHeight > 0 && boxH >= letterHeight * 0.62 && component.area >= letterArea * 0.35;
  });

  for (const word of words) {
    const nearby = remaining.filter((component) => {
      if (component.id === word.id) return false;
      const boxH = component.maxY - component.minY + 1;
      if (boxH > maxMarkHeight || component.area > maxMarkArea) return false;
      const gap = component.minX - word.maxX;
      if (gap < -2 || gap > Math.max(6, Math.round(letterHeight * 0.45))) return false;
      const raised = component.maxY <= word.minY + Math.round((word.maxY - word.minY + 1) * 0.55);
      return raised && overlapsVertically(component, {
        ...word,
        maxY: word.minY + Math.round((word.maxY - word.minY + 1) * 0.7),
      });
    });
    if (nearby.length === 0) continue;
    const clusterArea = nearby.reduce((sum, component) => sum + component.area, 0);
    const clusterMinX = Math.min(...nearby.map((component) => component.minX));
    const clusterMaxX = Math.max(...nearby.map((component) => component.maxX));
    const clusterWidth = clusterMaxX - clusterMinX + 1;
    const looksLikeTm =
      nearby.length >= 1 &&
      clusterWidth <= maxMarkHeight * 2.2 &&
      clusterArea <= maxMarkArea * 1.6;
    if (!looksLikeTm) continue;
    for (const mark of nearby) doomed.add(mark.id);
  }

  if (doomed.size === 0) {
    return { rgba, removed: false, markCount: 0 };
  }

  const out = new Uint8Array(rgba);
  for (const component of components) {
    if (!doomed.has(component.id)) continue;
    for (const pixel of component.pixels) {
      const o = pixel * 4;
      out[o] = 0;
      out[o + 1] = 0;
      out[o + 2] = 0;
      out[o + 3] = 0;
    }
  }
  return { rgba: out, removed: true, markCount: doomed.size };
}
