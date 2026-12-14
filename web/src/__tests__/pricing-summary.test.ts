import { describe, expect, it } from "vitest";
import { nextTierNudge } from "@/components/ui/pricing-summary";

describe("nextTierNudge", () => {
  it("nudges toward the next cheaper tier", () => {
    const n = nextTierNudge(3);
    expect(n?.add).toBe(2);
    expect(n?.label).toMatch(/\$12\.99/);
  });

  it("nudges toward custom quote near 100", () => {
    const n = nextTierNudge(95);
    expect(n?.add).toBe(5);
    expect(n?.label).toMatch(/100\+/);
  });

  it("returns null at 100+", () => {
    expect(nextTierNudge(100)).toBeNull();
  });
});
