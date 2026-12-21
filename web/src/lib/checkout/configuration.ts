import { z } from "zod";
import {
  FILAMENT_INVENTORY,
  isAllowedFilamentHex,
  isAllowedFilamentName,
  paletteHasHex,
  paletteHasName,
  type FilamentPaletteEntry,
} from "@/config/filament-inventory";
import { FALLBACK_CONSTRAINTS } from "@/config/product";
import { PRINT_DEFAULTS, PRINT_LIMITS } from "@/config/print-defaults";
import { uuidLike } from "@/lib/validation/uuid";
import {
  STORE_NOZZLE_MM,
  STORE_NOZZLE_UNSUPPORTED_CODE,
  STORE_NOZZLE_UNSUPPORTED_MESSAGE,
  isStoreNozzleMm,
} from "@/config/nozzle";

export type ProductConstraints = {
  min_width_mm?: number;
  max_width_mm?: number;
  min_height_mm?: number;
  max_height_mm?: number;
  min_thickness_mm?: number;
  max_thickness_mm?: number;
  max_colors?: number;
  min_quantity?: number;
  max_quantity?: number;
  nfc_allowed?: boolean;
  nfc_mount_types?: readonly string[];
  max_text_length?: number;
  max_notes_length?: number;
  complexity_color_threshold?: number;
  allowed_shapes?: readonly string[];
  allowed_fonts?: readonly string[];
  allowed_hole_placements?: Record<string, readonly string[]>;
};

const DEFAULT_PALETTE = [{ hex: "#F5F5F0", filamentName: "White" }] as const;

export type ConfigValidationIssue = {
  code: string;
  message: string;
  field?: string;
};

/**
 * Strip / reject per-keychain personalization. Every unit in a line is identical —
 * no custom names, name lists, or lettering fields.
 */
export function stripPersonalizationFields(
  raw: unknown,
): { ok: true; value: unknown } | { ok: false; issues: ConfigValidationIssue[] } {
  if (!raw || typeof raw !== "object") return { ok: true, value: raw };
  const o = { ...(raw as Record<string, unknown>) };
  const issues: ConfigValidationIssue[] = [];

  if ("namePersonalization" in o && o.namePersonalization != null) {
    issues.push({
      code: "personalization_not_supported",
      message: "Custom names are not available — every keychain in a line is identical.",
      field: "namePersonalization",
    });
  }
  if (Array.isArray(o.names) && o.names.length > 0) {
    issues.push({
      code: "personalization_not_supported",
      message: "Custom names are not available — every keychain in a line is identical.",
      field: "names",
    });
  }
  if (typeof o.text === "string" && o.text.trim().length > 0) {
    issues.push({
      code: "personalization_not_supported",
      message: "Name / text personalization is not available on orders.",
      field: "text",
    });
  }

  // Always clear lettering so snapshots stay empty.
  o.text = "";
  delete o.namePersonalization;
  delete o.names;

  if (issues.length) return { ok: false, issues };
  return { ok: true, value: o };
}

export const configurationInputSchema = z.object({
  productId: uuidLike,
  productConfigurationId: uuidLike.optional().nullable(),
  designId: uuidLike.optional().nullable(),
  /** Always empty — personalization removed; kept for snapshot compatibility. */
  text: z.string().max(0).optional().default(""),
  font: z.string().min(1).optional().default("Outfit"),
  palette: z
    .array(
      z.object({
        hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
        filamentId: uuidLike.optional().nullable(),
        filamentName: z.string().optional().nullable(),
      }),
    )
    .min(1)
    .max(4)
    .optional()
    .default([...DEFAULT_PALETTE]),
  size: z.object({
    widthMm: z.number().positive(),
    heightMm: z.number().positive(),
    thicknessMm: z.number().positive(),
  }),
  shape: z.string().min(1),
  holePlacement: z.string().min(1),
  /** 0 = square corners, 1 = max rounding (pill/circle). Shape mode only. */
  cornerRoundness: z.number().min(0).max(1).optional(),
  quantity: z.number().int().positive(),
  nfc: z.object({
    enabled: z.boolean(),
    targetUrl: z.string().optional().nullable(),
    mountType: z.enum(["surface", "recessed", "none"]).default("none"),
  }),
  notes: z.string().max(1000).optional().default(""),
  discountCode: z.string().max(64).optional().nullable(),
  complexity: z.boolean().optional(),
  /** Automatic conversion defaults — customer-facing knobs stay limited. */
  holeDiameterMm: z.number().positive().max(8).optional(),
  borderMm: z.number().positive().max(4).optional(),
  artworkHeightMm: z.number().positive().max(1.6).optional(),
  maxColors: z.number().int().min(1).max(4).optional(),
  /** Store prints with a 0.2 mm nozzle only. Omitted values lock to 0.2. */
  nozzleMm: z.number().positive().optional().default(STORE_NOZZLE_MM),
});

export type ConfigurationInput = z.infer<typeof configurationInputSchema>;

const URL_PATTERN = /^https:\/\/[^\s/$.?#].[^\s]*$/i;

/** Validate NFC URL: https only, no javascript:, reasonable length. */
export function validateNfcUrl(url: string | null | undefined): ConfigValidationIssue | null {
  if (!url || !url.trim()) {
    return {
      code: "nfc_url_required",
      message: "NFC upgrade requires a valid HTTPS URL.",
      field: "nfc.targetUrl",
    };
  }
  const trimmed = url.trim();
  if (trimmed.length > 2048) {
    return {
      code: "nfc_url_too_long",
      message: "NFC URL must be 2048 characters or fewer.",
      field: "nfc.targetUrl",
    };
  }
  if (!URL_PATTERN.test(trimmed)) {
    return {
      code: "nfc_url_invalid",
      message: "NFC URL must be a valid https:// address.",
      field: "nfc.targetUrl",
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return {
        code: "nfc_url_protocol",
        message: "Only HTTPS URLs are allowed for NFC.",
        field: "nfc.targetUrl",
      };
    }
  } catch {
    return {
      code: "nfc_url_invalid",
      message: "NFC URL must be a valid https:// address.",
      field: "nfc.targetUrl",
    };
  }
  return null;
}

type MergedConstraints = {
  min_width_mm: number;
  max_width_mm: number;
  min_height_mm: number;
  max_height_mm: number;
  min_thickness_mm: number;
  max_thickness_mm: number;
  max_colors: number;
  min_quantity: number;
  max_quantity: number;
  nfc_allowed: boolean;
  nfc_mount_types: readonly string[];
  max_text_length: number;
  max_notes_length: number;
  complexity_color_threshold: number;
  allowed_shapes: readonly string[];
  allowed_fonts: readonly string[];
  allowed_hole_placements: Record<string, readonly string[]>;
};

/** Legacy catalog cap from the 60 mm seed. Spec default is 75 mm overall. */
function alignedMaxMm(
  raw: number | undefined,
  fallback: number,
  specMax: number,
): number {
  const value = raw ?? fallback;
  return value === 60 ? Math.max(fallback, specMax) : value;
}

const CUSTOMER_LOOP_SIDES = [
  "top",
  "left",
  "right",
  "bottom",
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
  "corner",
] as const;

function withCustomerLoopSides(
  allowed: Record<string, readonly string[]>,
): Record<string, readonly string[]> {
  const next: Record<string, readonly string[]> = { ...allowed };
  for (const shape of ["contour", "shape"] as const) {
    next[shape] = Array.from(
      new Set([...(next[shape] ?? []), ...CUSTOMER_LOOP_SIDES]),
    );
  }
  return next;
}

function mergeConstraints(
  raw: ProductConstraints | null | undefined,
): MergedConstraints {
  const f = FALLBACK_CONSTRAINTS;
  return {
    min_width_mm: raw?.min_width_mm ?? f.min_width_mm,
    max_width_mm: alignedMaxMm(
      raw?.max_width_mm,
      f.max_width_mm,
      PRINT_LIMITS.maxWidthMm,
    ),
    min_height_mm: raw?.min_height_mm ?? f.min_height_mm,
    max_height_mm: alignedMaxMm(
      raw?.max_height_mm,
      f.max_height_mm,
      PRINT_LIMITS.maxHeightMm,
    ),
    min_thickness_mm: raw?.min_thickness_mm ?? f.min_thickness_mm,
    max_thickness_mm: raw?.max_thickness_mm ?? f.max_thickness_mm,
    max_colors: raw?.max_colors ?? f.max_colors,
    min_quantity: raw?.min_quantity ?? f.min_quantity,
    // Stale catalog rows still cap at 99/100. Allow quote-sized quantities.
    max_quantity: Math.max(raw?.max_quantity ?? f.max_quantity, f.max_quantity),
    nfc_allowed: raw?.nfc_allowed ?? f.nfc_allowed,
    nfc_mount_types: raw?.nfc_mount_types ?? f.nfc_mount_types,
    max_text_length: raw?.max_text_length ?? f.max_text_length,
    max_notes_length: raw?.max_notes_length ?? f.max_notes_length,
    complexity_color_threshold:
      raw?.complexity_color_threshold ?? f.complexity_color_threshold,
    // Always allow current customer shape ids even if DB constraints are stale.
    allowed_shapes: Array.from(
      new Set([
        ...(raw?.allowed_shapes ?? []),
        ...f.allowed_shapes,
      ]),
    ),
    allowed_fonts: raw?.allowed_fonts ?? f.allowed_fonts,
    allowed_hole_placements: withCustomerLoopSides({
      ...f.allowed_hole_placements,
      ...(raw?.allowed_hole_placements ?? {}),
    }),
  };
}

/**
 * Block unsupported combinations. Returns issues (empty = valid).
 * Complexity is inferred from palette length when not explicitly set.
 */
export function validateConfiguration(
  input: ConfigurationInput,
  constraintsRaw?: ProductConstraints | null,
  inventory?: readonly FilamentPaletteEntry[],
): {
  ok: boolean;
  issues: ConfigValidationIssue[];
  complexity: boolean;
  snapshot: Record<string, unknown>;
} {
  const c = mergeConstraints(constraintsRaw);
  const issues: ConfigValidationIssue[] = [];

  if (!c.allowed_shapes.includes(input.shape)) {
    issues.push({
      code: "shape_unsupported",
      message: `Shape "${input.shape}" is not supported.`,
      field: "shape",
    });
  }

  if (!c.allowed_fonts.includes(input.font)) {
    issues.push({
      code: "font_unsupported",
      message: `Font "${input.font}" is not supported.`,
      field: "font",
    });
  }

  const holesForShape = c.allowed_hole_placements[input.shape] ?? [];
  const legacyHoles = FALLBACK_CONSTRAINTS.legacy_hole_placements as readonly string[];
  const holeOk =
    holesForShape.includes(input.holePlacement) ||
    legacyHoles.includes(input.holePlacement);
  if (c.allowed_shapes.includes(input.shape) && !holeOk) {
    issues.push({
      code: "hole_placement_unsupported",
      message: `Hole placement "${input.holePlacement}" is not supported for shape "${input.shape}".`,
      field: "holePlacement",
    });
  }

  const roundness = input.cornerRoundness ?? FALLBACK_CONSTRAINTS.default_corner_roundness;
  if (roundness < 0 || roundness > 1) {
    issues.push({
      code: "corner_roundness_out_of_range",
      message: "Corner roundness must be between 0 and 1.",
      field: "cornerRoundness",
    });
  }

  if (
    input.size.widthMm < c.min_width_mm ||
    input.size.widthMm > c.max_width_mm
  ) {
    issues.push({
      code: "width_out_of_range",
      message: `Width must be between ${c.min_width_mm} and ${c.max_width_mm} mm.`,
      field: "size.widthMm",
    });
  }
  if (
    input.size.heightMm < c.min_height_mm ||
    input.size.heightMm > c.max_height_mm
  ) {
    issues.push({
      code: "height_out_of_range",
      message: `Height must be between ${c.min_height_mm} and ${c.max_height_mm} mm.`,
      field: "size.heightMm",
    });
  }
  const nozzleMm = input.nozzleMm ?? STORE_NOZZLE_MM;
  if (!isStoreNozzleMm(nozzleMm)) {
    issues.push({
      code: STORE_NOZZLE_UNSUPPORTED_CODE,
      message: STORE_NOZZLE_UNSUPPORTED_MESSAGE,
      field: "nozzleMm",
    });
  }

  if (
    input.size.thicknessMm < c.min_thickness_mm ||
    input.size.thicknessMm > c.max_thickness_mm
  ) {
    issues.push({
      code: "thickness_out_of_range",
      message: `Thickness must be between ${c.min_thickness_mm} and ${c.max_thickness_mm} mm.`,
      field: "size.thicknessMm",
    });
  }

  // AMS hard limit: palette is the TOTAL filament count (base/border/artwork/text).
  const amsMax = Math.min(4, c.max_colors);
  if (input.palette.length > amsMax) {
    issues.push({
      code: "too_many_colors",
      message: `Max ${amsMax} colors total (includes base, border, artwork, and text).`,
      field: "palette",
    });
  }

  // Closed inventory: every swatch must be one of the owner-added store colors.
  const live = inventory && inventory.length > 0 ? inventory : FILAMENT_INVENTORY;
  const seenHex = new Set<string>();
  for (let i = 0; i < input.palette.length; i++) {
    const swatch = input.palette[i]!;
    const hexOk = inventory?.length
      ? paletteHasHex(swatch.hex, live)
      : isAllowedFilamentHex(swatch.hex);
    const nameOk = swatch.filamentName
      ? inventory?.length
        ? paletteHasName(swatch.filamentName, live)
        : isAllowedFilamentName(swatch.filamentName)
      : true;
    if (!hexOk || !nameOk) {
      issues.push({
        code: "filament_not_in_inventory",
        message: `Color ${swatch.hex}${swatch.filamentName ? ` (${swatch.filamentName})` : ""} is not in our stocked colors.`,
        field: `palette.${i}`,
      });
    }
    const key = swatch.hex.toUpperCase();
    if (seenHex.has(key)) {
      issues.push({
        code: "duplicate_filament",
        message: "Each color may be used only once in the palette.",
        field: `palette.${i}`,
      });
    }
    seenHex.add(key);
  }

  if (input.quantity < c.min_quantity || input.quantity > c.max_quantity) {
    issues.push({
      code: "quantity_out_of_range",
      message: `Quantity must be between ${c.min_quantity} and ${c.max_quantity}.`,
      field: "quantity",
    });
  }

  // Personalization removed: lettering must stay empty (identical units per line).
  const text = "";
  if ((input.text ?? "").trim().length > 0) {
    issues.push({
      code: "personalization_not_supported",
      message: "Name / text personalization is not available on orders.",
      field: "text",
    });
  }

  const notes = input.notes ?? "";
  if (notes.length > c.max_notes_length) {
    issues.push({
      code: "notes_too_long",
      message: `Notes must be ${c.max_notes_length} characters or fewer.`,
      field: "notes",
    });
  }

  if (input.nfc.enabled) {
    if (!c.nfc_allowed) {
      issues.push({
        code: "nfc_not_allowed",
        message: "NFC upgrade is not available for this product.",
        field: "nfc.enabled",
      });
    } else {
      const urlIssue = validateNfcUrl(input.nfc.targetUrl);
      if (urlIssue) issues.push(urlIssue);

      if (
        input.nfc.mountType !== "none" &&
        !c.nfc_mount_types.includes(input.nfc.mountType)
      ) {
        issues.push({
          code: "nfc_mount_unsupported",
          message: `NFC mount type "${input.nfc.mountType}" is not supported.`,
          field: "nfc.mountType",
        });
      }
      if (input.nfc.mountType === "none") {
        issues.push({
          code: "nfc_mount_required",
          message: "Choose a surface or recessed NFC mount when NFC is enabled.",
          field: "nfc.mountType",
        });
      }
    }
  }

  // Multicolor (≤ AMS 4) carries NO surcharge — never infer complexity from palette.
  const complexity = false;

  const snapshot = {
    productId: input.productId,
    productConfigurationId: input.productConfigurationId ?? null,
    designId: input.designId ?? null,
    text,
    font: input.font,
    palette: input.palette.slice(0, amsMax),
    size: input.size,
    shape: input.shape,
    holePlacement: input.holePlacement,
    cornerRoundness: input.cornerRoundness ?? FALLBACK_CONSTRAINTS.default_corner_roundness,
    holeDiameterMm: input.holeDiameterMm ?? PRINT_DEFAULTS.holeDiameterMm,
    borderMm: input.borderMm ?? 1.5,
    artworkHeightMm: input.artworkHeightMm ?? 0.6,
    maxColors: amsMax,
    nozzleMm: STORE_NOZZLE_MM,
    quantity: input.quantity,
    nfc: {
      enabled: input.nfc.enabled,
      targetUrl: input.nfc.enabled ? (input.nfc.targetUrl?.trim() ?? null) : null,
      mountType: input.nfc.enabled ? input.nfc.mountType : "none",
    },
    notes,
    complexity,
    approvedAt: new Date().toISOString(),
  };

  return { ok: issues.length === 0, issues, complexity, snapshot };
}
