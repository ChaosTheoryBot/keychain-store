import { describe, expect, it } from "vitest";
import { brand, isSupportedInputMode } from "@/config/brand";

describe("brand config", () => {
  it("exposes the locked brand name, domain, and accent", () => {
    expect(brand.name).toBe("Custom Keyworks");
    expect(brand.domain).toBe("customkeyworks.com");
    expect(brand.supportEmail).toBe("hello@customkeyworks.com");
    expect(brand.accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it("limits advertised filament colors to AMS capacity", () => {
    expect(brand.supported.maxFilamentColors).toBe(4);
  });

  it("validates supported input modes", () => {
    expect(isSupportedInputMode("AI text prompt")).toBe(true);
    expect(isSupportedInputMode("telepathy")).toBe(false);
  });

  it("keeps starting price aligned with seed assumptions", () => {
    expect(brand.pricing.startingFromUsd).toBe(15);
  });
});
