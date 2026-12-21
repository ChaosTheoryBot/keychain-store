import { describe, expect, it } from "vitest";
import { nextTierNudge } from "@/components/ui/pricing-summary";

describe("nextTierNudge", () => {
  it("nudges toward the next cheaper tier", () => {
    const n = nextTierNudge(3);
    expect(n?.add).toBe(2);
    expect(n?.label).toMatch(/\$7\.99/);
  });

  it("nudges toward custom quote near 250", () => {
    const n = nextTierNudge(245);
    expect(n?.add).toBe(5);
    expect(n?.label).toMatch(/250\+/);
  });

  it("returns null at 250+", () => {
    expect(nextTierNudge(250)).toBeNull();
  });
});
