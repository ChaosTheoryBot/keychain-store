import { describe, expect, it } from "vitest";
import { brand, isSupportedInputMode } from "@/config/brand";

describe("brand config", () => {
  it("exposes the locked brand name, domain, palette, and logo", () => {
    expect(brand.name).toBe("Custom Keyworks");
    expect(brand.domain).toBe("customkeyworks.com");
    expect(brand.supportEmail).toBe("hello@customkeyworks.com");
    expect(brand.colors.primaryTeal).toBe("#087F78");
    expect(brand.colors.softMint).toBe("#C9F7EE");
    expect(brand.colors.warmWhite).toBe("#FAF9F6");
    expect(brand.colors.charcoal).toBe("#242424");
    expect(brand.colors.lightBorder).toBe("#E5E4E0");
    expect(brand.accent).toBe("#087F78");
    expect(brand.logo.header).toContain("custom-keyworks-logo");
    expect(brand.logo.headerOnDark).toContain("logo-white");
  });

  it("limits advertised filament colors to AMS capacity", () => {
    expect(brand.supported.maxFilamentColors).toBe(4);
  });

  it("validates supported input modes", () => {
    expect(isSupportedInputMode("Company logo upload (any brand mark)")).toBe(
      true,
    );
    expect(
      isSupportedInputMode("AI text prompt (any subject you describe)"),
    ).toBe(true);
    expect(isSupportedInputMode("telepathy")).toBe(false);
  });

  it("keeps starting price aligned with seed assumptions", () => {
    expect(brand.pricing.startingFromUsd).toBe(14.99);
    expect(brand.pricing.startingFromCents).toBe(1499);
  });
});
