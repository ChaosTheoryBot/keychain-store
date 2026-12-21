import { describe, expect, it } from "vitest";
import { brand, isSupportedInputMode } from "@/config/brand";

describe("brand config", () => {
  it("exposes the locked brand name, domain, palette, and logo", () => {
    expect(brand.name).toBe("Custom Keyworks");
    expect(brand.domain).toBe("customkeyworks.com");
    expect(brand.supportEmail).toBe("hello@customkeyworks.com");
    expect(brand.business.addressLine1).toContain("PLACEHOLDER");
    expect(brand.colors.primarySky).toBe("#38BDF8");
    expect(brand.colors.softSky).toBe("#7DD3FC");
    expect(brand.colors.background).toBe("#0C1017");
    expect(brand.accent).toBe("#38BDF8");
    expect(brand.accentHover).toBe("#0EA5E9");
    expect(brand.accentForeground).toBe("#0B1220");
    expect(brand.logo.header).toBe("/brand/custom-keyworks-logo-header-v2.png");
    expect(brand.logo.full).toBe("/brand/custom-keyworks-logo.png");
    expect(brand.logo.headerOnDark).toBe(brand.logo.header);
    expect(brand.logo.fullOnDark).toBe(brand.logo.full);
    expect(brand.heroBanner.src).toBe("/brand/homepage-hero-banner.png");
    expect(brand.heroBanner.width).toBe(1774);
    expect(brand.heroBanner.height).toBe(887);
    expect(brand.heroBanner.headline).toBe("Your Ideas. Made Real.");
  });

  it("does not keep legacy teal accent hex values", () => {
    const serialized = JSON.stringify(brand).toLowerCase();
    expect(serialized).not.toContain("087f78");
    expect(serialized).not.toContain("066861");
    expect(serialized).not.toContain("c9f7ee");
  });

  it("limits advertised filament colors to AMS capacity", () => {
    expect(brand.supported.maxFilamentColors).toBe(4);
  });

  it("advertises only the 0.2 mm nozzle", () => {
    expect(brand.supported.nozzlesMm).toEqual([0.2]);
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
