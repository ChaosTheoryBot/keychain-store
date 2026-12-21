import { describe, expect, it } from "vitest";
import {
  FILAMENT_INVENTORY,
  findFilamentByHex,
  isAllowedFilamentHex,
  isAllowedFilamentName,
  snapHexToInventory,
} from "@/config/filament-inventory";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";

describe("owner filament inventory", () => {
  it("lists the owner stocked colors, including Army Green", () => {
    expect(FILAMENT_INVENTORY).toHaveLength(9);
    expect(FILAMENT_INVENTORY.map((f) => f.name)).toEqual([
      "Black",
      "White",
      "Navy",
      "Blue",
      "Red",
      "Yellow",
      "Purple",
      "Gray",
      "Army Green",
    ]);
    expect(FILAMENT_INVENTORY.find((f) => f.name === "Navy")?.hex).toBe("#1B2A4A");
    expect(FILAMENT_INVENTORY.find((f) => f.name === "Gray")?.hex).toBe("#6B7280");
    expect(FILAMENT_INVENTORY.find((f) => f.name === "Army Green")?.hex).toBe(
      "#4B5320",
    );
  });

  it("exposes hex + name for preview and 3MF mapping", () => {
    for (const sku of FILAMENT_INVENTORY) {
      expect(sku.hex).toMatch(/^#[0-9A-F]{6}$/i);
      expect(sku.name.length).toBeGreaterThan(0);
      expect(findFilamentByHex(sku.hex)?.id).toBe(sku.id);
      expect(isAllowedFilamentHex(sku.hex)).toBe(true);
      expect(isAllowedFilamentName(sku.name)).toBe(true);
    }
  });

  it("mirrors into the studio default inventory used for AI quantization", () => {
    expect(DEFAULT_FILAMENT_INVENTORY).toHaveLength(9);
    expect(DEFAULT_FILAMENT_INVENTORY.map((f) => f.colorName)).toEqual(
      FILAMENT_INVENTORY.map((f) => f.name),
    );
  });

  it("keeps AMS max at 4 distinct colors per keychain", () => {
    expect(AMS_MAX_FILAMENT_COLORS).toBe(4);
    expect(FILAMENT_INVENTORY.length).toBeGreaterThan(AMS_MAX_FILAMENT_COLORS);
  });

  it("snaps unlisted colors onto the owner stock", () => {
    expect(snapHexToInventory("#000000")).toBe("#1A1A1A");
    expect(snapHexToInventory("#FFFFFF")).toBe("#F5F5F0");
    expect(snapHexToInventory("#235994")).toBe("#1B2A4A");
    expect(snapHexToInventory("#2EABDE")).toBe("#2563EB");
    expect(snapHexToInventory("#6B7280")).toBe("#6B7280");
    expect(snapHexToInventory("#1B2A4A")).toBe("#1B2A4A");
    expect(snapHexToInventory("#4B5320")).toBe("#4B5320");
    expect(isAllowedFilamentHex(snapHexToInventory("#00FF00"))).toBe(true);
    expect(isAllowedFilamentHex(snapHexToInventory("#22C55E"))).toBe(true);
  });

  it("snaps onto a live owner subset instead of inventing a color", () => {
    const live = [
      { name: "Black", hex: "#1A1A1A" },
      { name: "White", hex: "#F5F5F0" },
    ];
    expect(snapHexToInventory("#2563EB", live)).toBe("#1A1A1A");
    expect(snapHexToInventory("#F5F5F0", live)).toBe("#F5F5F0");
  });
});
