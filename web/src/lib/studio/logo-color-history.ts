/**
 * Undo stack for studio logo color assignments on the current upload.
 */

import type { LogoColorAnalysis } from "@/lib/studio/logo-colors";

export type LogoColorSnapshot = {
  rgba: Uint8Array;
  analysis: LogoColorAnalysis;
};

export function snapshotLogoColors(
  rgba: Uint8Array,
  analysis: LogoColorAnalysis,
): LogoColorSnapshot {
  return {
    rgba: new Uint8Array(rgba),
    analysis: {
      width: analysis.width,
      height: analysis.height,
      detectedCount: analysis.detectedCount,
      elements: analysis.elements.map((element) => ({ ...element })),
      labels: new Int32Array(analysis.labels),
    },
  };
}

export function pushLogoColorHistory(
  history: readonly LogoColorSnapshot[],
  current: LogoColorSnapshot,
): LogoColorSnapshot[] {
  return [...history, snapshotLogoColors(current.rgba, current.analysis)];
}

export function undoLogoColorHistory(history: readonly LogoColorSnapshot[]): {
  restored: LogoColorSnapshot | null;
  history: LogoColorSnapshot[];
} {
  if (history.length === 0) {
    return { restored: null, history: [] };
  }
  const restored = history[history.length - 1]!;
  return {
    restored: snapshotLogoColors(restored.rgba, restored.analysis),
    history: history.slice(0, -1),
  };
}
