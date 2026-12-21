import { describe, expect, it } from "vitest";
import {
  STORE_NOZZLE_MM,
  assertStoreNozzle,
  compatibleStoreNozzlesMm,
} from "@/config/nozzle";
import { brand } from "@/config/brand";
import { FILAMENT_INVENTORY, snapHexToInventory } from "@/config/filament-inventory";
import { cartLineToConfiguration } from "@/lib/checkout/cart-line-configuration";
import { configurationInputSchema } from "@/lib/checkout/configuration";
import { mergeOwnerStockFilaments } from "@/lib/studio/load-filaments";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";

describe("0.2 mm nozzle lock", () => {
  it("locks the store nozzle at 0.2 mm", () => {
    expect(STORE_NOZZLE_MM).toBe(0.2);
    expect(brand.supported.nozzlesMm).toEqual([0.2]);
  });

  it("allows an omitted nozzle and an explicit 0.2 mm nozzle", () => {
    expect(assertStoreNozzle({}).ok).toBe(true);
    expect(assertStoreNozzle({ nozzleMm: 0.2 }).ok).toBe(true);
    expect(assertStoreNozzle({ configuration: { nozzle_mm: 0.2 } }).ok).toBe(
      true,
    );
  });

  it("rejects any other nozzle on checkout and quote payloads", () => {
    const checkout = assertStoreNozzle({
      lines: [{ quantity: 1, nozzleMm: 0.4 }],
    });
    expect(checkout.ok).toBe(false);
    if (!checkout.ok) expect(checkout.code).toBe("nozzle_unsupported");

    const quote = assertStoreNozzle({ quantity: 1, nozzle_mm: 0.4 });
    expect(quote.ok).toBe(false);
  });

  it("rejects filament compatibility that includes another nozzle", () => {
    expect(compatibleStoreNozzlesMm([0.2]).ok).toBe(true);
    expect(compatibleStoreNozzlesMm([0.2, 0.4]).ok).toBe(false);
    expect(compatibleStoreNozzlesMm([0.4]).ok).toBe(false);
  });

  it("locks cart checkout configurations to 0.2 mm", () => {
    const parsed = configurationInputSchema.parse(
      cartLineToConfiguration(
        {
          designId: "147b7d92-0000-4000-8000-000000000001",
          quantity: 1,
          nfcEnabled: false,
        },
        null,
      ),
    );
    expect(parsed.nozzleMm).toBe(0.2);
  });
});

describe("Army Green store color", () => {
  it("is a selectable owner color alongside the existing stock", () => {
    expect(FILAMENT_INVENTORY.some((f) => f.name === "Army Green")).toBe(true);
    expect(FILAMENT_INVENTORY.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        "Black",
        "White",
        "Navy",
        "Blue",
        "Red",
        "Yellow",
        "Purple",
        "Gray",
      ]),
    );
  });

  it("counts as one of the 4 allowed keychain colors", () => {
    expect(AMS_MAX_FILAMENT_COLORS).toBe(4);
    expect(FILAMENT_INVENTORY.length).toBeGreaterThan(AMS_MAX_FILAMENT_COLORS);
  });

  it("keeps Navy distinct from Gray after Army Green is added", () => {
    expect(snapHexToInventory("#235994")).toBe("#1B2A4A");
    expect(snapHexToInventory("#1B2A4A")).toBe("#1B2A4A");
    expect(snapHexToInventory("#6B7280")).toBe("#6B7280");
    expect(snapHexToInventory("#4B5320")).toBe("#4B5320");
  });

  it("adds Army Green when the live catalog has not been migrated yet", () => {
    const liveWithoutArmy = FILAMENT_INVENTORY.filter(
      (f) => f.name !== "Army Green",
    ).map((f) => ({
      id: f.id,
      color_name: f.name,
      color_hex: f.hex,
      brand: f.brand,
      is_available: true,
    }));
    const merged = mergeOwnerStockFilaments(liveWithoutArmy);
    expect(merged.map((f) => f.colorName)).toContain("Army Green");
    expect(merged.map((f) => f.colorName)).toContain("Navy");
    expect(merged.map((f) => f.colorName)).toContain("Gray");
  });

  it("does not revive Army Green after the owner turns it off", () => {
    const live = FILAMENT_INVENTORY.map((f) => ({
      id: f.id,
      color_name: f.name,
      color_hex: f.hex,
      brand: f.brand,
      is_available: f.name !== "Army Green",
    }));
    const merged = mergeOwnerStockFilaments(live);
    expect(merged.map((f) => f.colorName)).not.toContain("Army Green");
    expect(merged.map((f) => f.colorName)).toContain("Gray");
  });
});
