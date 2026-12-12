/**
 * Real generation pipeline stages shown in the Studio progress bar.
 * Client advances through these while /api/studio/generate runs; the server
 * also returns which stages completed for honesty in the response.
 */

export const GENERATION_STAGES = [
  {
    id: "validate",
    label: "Checking upload",
    weight: 8,
  },
  {
    id: "quality",
    label: "Image quality gate",
    weight: 12,
  },
  {
    id: "prompt",
    label: "Building print-friendly prompt",
    weight: 10,
  },
  {
    id: "generate",
    label: "Generating artwork",
    weight: 40,
  },
  {
    id: "quantize",
    label: "Mapping to filament colors",
    weight: 18,
  },
  {
    id: "store",
    label: "Saving preview",
    weight: 12,
  },
] as const;

export type GenerationStageId = (typeof GENERATION_STAGES)[number]["id"];

export type StageProgress = {
  stageId: GenerationStageId;
  label: string;
  /** 0–100 overall */
  percent: number;
  /** Index of active stage (0-based); equals length when done */
  activeIndex: number;
  done: boolean;
};

/** Cumulative percent up to (but not including) stage index. */
export function stageStartPercent(index: number): number {
  let sum = 0;
  for (let i = 0; i < index && i < GENERATION_STAGES.length; i++) {
    sum += GENERATION_STAGES[i]!.weight;
  }
  return sum;
}

export function stageProgressAt(
  activeIndex: number,
  withinStage = 0.45,
): StageProgress {
  const n = GENERATION_STAGES.length;
  if (activeIndex >= n) {
    const last = GENERATION_STAGES[n - 1]!;
    return {
      stageId: last.id,
      label: "Done",
      percent: 100,
      activeIndex: n,
      done: true,
    };
  }
  const stage = GENERATION_STAGES[activeIndex]!;
  const start = stageStartPercent(activeIndex);
  const pct = Math.min(
    99,
    Math.round(start + stage.weight * Math.min(1, Math.max(0, withinStage))),
  );
  return {
    stageId: stage.id,
    label: stage.label,
    percent: pct,
    activeIndex,
    done: false,
  };
}

/**
 * Advance stages on a timer while a long request is in flight.
 * Speeds up early stages; dwells on "generate" until the caller finishes.
 */
export function createStageTicker(
  onTick: (progress: StageProgress) => void,
): { stop: (final?: boolean) => void } {
  let index = 0;
  let within = 0.15;
  let stopped = false;
  onTick(stageProgressAt(index, within));

  const id = setInterval(() => {
    if (stopped) return;
    // Dwell on generate (index 3) until caller finishes
    if (index === 3) {
      within = Math.min(0.85, within + 0.04);
      onTick(stageProgressAt(index, within));
      return;
    }
    within += 0.35;
    if (within >= 1) {
      index = Math.min(index + 1, 3); // don't pass generate until done
      within = 0.2;
    }
    onTick(stageProgressAt(index, within));
  }, 450);

  return {
    stop(final = true) {
      stopped = true;
      clearInterval(id);
      if (final) onTick(stageProgressAt(GENERATION_STAGES.length, 1));
    },
  };
}
