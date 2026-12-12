import { describe, expect, it } from "vitest";
import {
  GENERATION_STAGES,
  stageProgressAt,
  stageStartPercent,
} from "@/lib/studio/generation-stages";

describe("generation progress stages", () => {
  it("defines ordered stages that sum to 100 weight", () => {
    const sum = GENERATION_STAGES.reduce((s, x) => s + x.weight, 0);
    expect(sum).toBe(100);
    expect(GENERATION_STAGES.map((s) => s.id)).toEqual([
      "validate",
      "quality",
      "prompt",
      "generate",
      "quantize",
      "store",
    ]);
  });

  it("reports percent within stages and 100 when done", () => {
    expect(stageStartPercent(0)).toBe(0);
    const mid = stageProgressAt(3, 0.5);
    expect(mid.stageId).toBe("generate");
    expect(mid.percent).toBeGreaterThan(30);
    expect(mid.percent).toBeLessThan(100);
    expect(stageProgressAt(GENERATION_STAGES.length).percent).toBe(100);
    expect(stageProgressAt(GENERATION_STAGES.length).done).toBe(true);
  });
});
