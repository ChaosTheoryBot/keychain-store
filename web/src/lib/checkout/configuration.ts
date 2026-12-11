import { z } from "zod";
import {
  isAllowedFilamentHex,
  isAllowedFilamentName,
} from "@/config/filament-inventory";
import {
  FALLBACK_CONSTRAINTS,
  FINISH_OPTIONS,
  finishRaiseMm,
  normalizeFinish,
  type FinishId,
} from "@/config/product";
import {
  NAME_MAX_LENGTH,
  NFC_CONTENT_TYPES,
  expandNamesForQuantity,
  type NfcContentTypeId,
} from "@/config/upgrades";
import { uuidLike } from "@/lib/validation/uuid";

const finishIds = FINISH_OPTIONS.map((f) => f.id) as [FinishId, ...FinishId[]];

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
  name_personalization_allowed?: boolean;
  nfc_content_types?: readonly string[];
};

const nfcContentTypeIds = NFC_CONTENT_TYPES.map((t) => t.id) as [
  NfcContentTypeId,
  ...NfcContentTypeId[],
];

export const namePersonalizationSchema = z.object({
  enabled: z.boolean().default(false),
  mode: z.enum(["same", "unique"]).default("same"),
  sharedName: z.string().max(NAME_MAX_LENGTH).optional().default(""),
  names: z.array(z.string().max(NAME_MAX_LENGTH)).max(100).optional().default([]),
  font: z.string().min(1).optional().default("Outfit"),
  textColorHex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .optional()
    .default("#1A1A1A"),
  nameplateBgHex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .optional()
    .default("#F5F5F0"),
});

export const configurationInputSchema = z.object({
  productId: uuidLike,
  productConfigurationId: uuidLike.optional().nullable(),
  designId: uuidLike.optional().nullable(),
  text: z.string().max(200).optional().default(""),
  font: z.string().min(1),
  palette: z
    .array(
      z.object({
        hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
        filamentId: uuidLike.optional().nullable(),
        filamentName: z.string().optional().nullable(),
      }),
    )
    .min(1)
    .max(4),
  size: z.object({
    widthMm: z.number().positive(),
    heightMm: z.number().positive(),
    thicknessMm: z.number().positive(),
  }),
  shape: z.string().min(1),
  holePlacement: z.string().min(1),
  quantity: z.number().int().positive(),
  nfc: z.object({
    enabled: z.boolean(),
    targetUrl: z.string().optional().nullable(),
    mountType: z
      .enum(["surface", "recessed", "embedded", "none"])
      .default("none"),
    contentType: z.enum(nfcContentTypeIds).optional().default("website"),
    destinationMode: z.enum(["same", "individual"]).optional().default("same"),
    destinations: z.array(z.string().max(2048)).max(100).optional().default([]),
  }),
  namePersonalization: namePersonalizationSchema.optional(),
  units: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        name: z.string().max(NAME_MAX_LENGTH).optional().default(""),
        nfcDestination: z.string().max(2048).optional().nullable(),
        nfcContentType: z.enum(nfcContentTypeIds).optional(),
      }),
    )
    .max(100)
    .optional(),
  notes: z.string().max(1000).optional().default(""),
  discountCode: z.string().max(64).optional().nullable(),
  complexity: z.boolean().optional(),
  holeDiameterMm: z.number().positive().max(5).optional(),
  borderMm: z.number().positive().max(3).optional(),
  /** 0 allowed for Flat finish. */
  artworkHeightMm: z.number().min(0).max(1.6).optional(),
  finish: z.enum(finishIds).optional().default("embossed"),
  /** Per-color raised overrides keyed by hex (e.g. {"#1A1A1A": true}). */
  regionOverrides: z
    .record(z.string().regex(/^#[0-9A-Fa-f]{6}$/), z.boolean())
    .optional()
    .default({}),
  maxColors: z.number().int().min(1).max(4).optional(),
});

export type ConfigurationInput = z.infer<typeof configurationInputSchema>;

export type ConfigValidationIssue = {
  code: string;
  message: string;
  field?: string;
};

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
  name_personalization_allowed: boolean;
};

function mergeConstraints(
  raw: ProductConstraints | null | undefined,
): MergedConstraints {
  const f = FALLBACK_CONSTRAINTS;
  return {
    min_width_mm: raw?.min_width_mm ?? f.min_width_mm,
    max_width_mm: raw?.max_width_mm ?? f.max_width_mm,
    min_height_mm: raw?.min_height_mm ?? f.min_height_mm,
    max_height_mm: raw?.max_height_mm ?? f.max_height_mm,
    min_thickness_mm: raw?.min_thickness_mm ?? f.min_thickness_mm,
    max_thickness_mm: raw?.max_thickness_mm ?? f.max_thickness_mm,
    max_colors: raw?.max_colors ?? f.max_colors,
    min_quantity: raw?.min_quantity ?? f.min_quantity,
    max_quantity: raw?.max_quantity ?? f.max_quantity,
    nfc_allowed: raw?.nfc_allowed ?? f.nfc_allowed,
    nfc_mount_types: raw?.nfc_mount_types ?? [
      ...f.nfc_mount_types,
      "embedded",
    ],
    max_text_length: raw?.max_text_length ?? f.max_text_length,
    max_notes_length: raw?.max_notes_length ?? f.max_notes_length,
    complexity_color_threshold:
      raw?.complexity_color_threshold ?? f.complexity_color_threshold,
    allowed_shapes: raw?.allowed_shapes ?? f.allowed_shapes,
    allowed_fonts: raw?.allowed_fonts ?? f.allowed_fonts,
    allowed_hole_placements: {
      ...f.allowed_hole_placements,
      ...(raw?.allowed_hole_placements ?? {}),
    },
    name_personalization_allowed: raw?.name_personalization_allowed ?? true,
  };
}

function contentTypeNeedsUrl(id: string): boolean {
  return NFC_CONTENT_TYPES.find((t) => t.id === id)?.needsUrl ?? true;
}

function buildUnitsSnapshot(input: ConfigurationInput): Array<{
  index: number;
  name: string;
  nfcDestination: string | null;
  nfcContentType: string | null;
  shape: string;
  size: ConfigurationInput["size"];
  holePlacement: string;
  palette: ConfigurationInput["palette"];
}> {
  const np = input.namePersonalization;
  const names = np?.enabled
    ? expandNamesForQuantity(
        input.quantity,
        np.mode,
        np.sharedName ?? "",
        np.names ?? [],
      )
    : Array.from({ length: input.quantity }, () => (input.text ?? "").trim());

  const contentType = input.nfc.contentType ?? "website";
  const destMode = input.nfc.destinationMode ?? "same";
  let destinations: (string | null)[] = [];
  if (!input.nfc.enabled) {
    destinations = Array.from({ length: input.quantity }, () => null);
  } else if (contentType === "blank") {
    destinations = Array.from({ length: input.quantity }, () => null);
  } else if (destMode === "same") {
    const shared = (input.nfc.targetUrl ?? "").trim() || null;
    destinations = Array.from({ length: input.quantity }, () => shared);
  } else {
    const list = input.nfc.destinations ?? [];
    destinations = Array.from({ length: input.quantity }, (_, i) => {
      const v = (list[i] ?? "").trim();
      return v || null;
    });
  }

  return Array.from({ length: input.quantity }, (_, i) => ({
    index: i,
    name: names[i] ?? "",
    nfcDestination: destinations[i] ?? null,
    nfcContentType: input.nfc.enabled ? contentType : null,
    shape: input.shape,
    size: input.size,
    holePlacement: input.holePlacement,
    palette: input.palette,
  }));
}

/**
 * Block unsupported combinations. Returns issues (empty = valid).
 * All money is priced separately on the server — this only validates config.
 */
export function validateConfiguration(
  input: ConfigurationInput,
  constraintsRaw?: ProductConstraints | null,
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
  if (
    c.allowed_shapes.includes(input.shape) &&
    !holesForShape.includes(input.holePlacement)
  ) {
    issues.push({
      code: "hole_placement_unsupported",
      message: `Hole placement "${input.holePlacement}" is not supported for shape "${input.shape}".`,
      field: "holePlacement",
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

  const amsMax = Math.min(4, c.max_colors);
  if (input.palette.length > amsMax) {
    issues.push({
      code: "too_many_colors",
      message: `At most ${amsMax} filament colors total (AMS limit — includes base, border, artwork, and text).`,
      field: "palette",
    });
  }

  const seenHex = new Set<string>();
  for (let i = 0; i < input.palette.length; i++) {
    const swatch = input.palette[i]!;
    const hexOk = isAllowedFilamentHex(swatch.hex);
    const nameOk = swatch.filamentName
      ? isAllowedFilamentName(swatch.filamentName)
      : true;
    if (!hexOk || !nameOk) {
      issues.push({
        code: "filament_not_in_inventory",
        message: `Color ${swatch.hex}${swatch.filamentName ? ` (${swatch.filamentName})` : ""} is not in the owner filament inventory.`,
        field: `palette.${i}`,
      });
    }
    const key = swatch.hex.toUpperCase();
    if (seenHex.has(key)) {
      issues.push({
        code: "duplicate_filament",
        message: "Each filament color may be used only once in the palette.",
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

  const text = input.text ?? "";
  if (text.length > c.max_text_length) {
    issues.push({
      code: "text_too_long",
      message: `Text must be ${c.max_text_length} characters or fewer.`,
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

  const np = input.namePersonalization;
  if (np?.enabled) {
    if (!c.name_personalization_allowed) {
      issues.push({
        code: "name_personalization_not_allowed",
        message: "Individual name personalization is not available for this product.",
        field: "namePersonalization.enabled",
      });
    }
    if (np.font && !c.allowed_fonts.includes(np.font)) {
      issues.push({
        code: "name_font_unsupported",
        message: `Name font "${np.font}" is not supported.`,
        field: "namePersonalization.font",
      });
    }
    const expanded = expandNamesForQuantity(
      input.quantity,
      np.mode,
      np.sharedName ?? "",
      np.names ?? [],
    );
    if (np.mode === "same" && !expanded[0]) {
      issues.push({
        code: "name_required",
        message: "Enter a name for the nameplate.",
        field: "namePersonalization.sharedName",
      });
    }
    if (np.mode === "unique") {
      if ((np.names ?? []).length !== input.quantity) {
        issues.push({
          code: "name_count_mismatch",
          message: `Provide exactly ${input.quantity} names (one per keychain). Got ${(np.names ?? []).length}.`,
          field: "namePersonalization.names",
        });
      }
      const empty = expanded.findIndex((n) => !n);
      if (empty >= 0) {
        issues.push({
          code: "name_required",
          message: `Name #${empty + 1} is empty.`,
          field: `namePersonalization.names.${empty}`,
        });
      }
    }
  }

  if (input.nfc.enabled) {
    if (!c.nfc_allowed) {
      issues.push({
        code: "nfc_not_allowed",
        message: "NFC upgrade is not available for this product.",
        field: "nfc.enabled",
      });
    } else {
      const mount =
        input.nfc.mountType === "none" ? "embedded" : input.nfc.mountType;
      // Embedded is always allowed for this upgrade; legacy surface/recessed need allow-list
      if (
        mount !== "embedded" &&
        !c.nfc_mount_types.includes(mount)
      ) {
        issues.push({
          code: "nfc_mount_unsupported",
          message: `NFC mount type "${mount}" is not supported.`,
          field: "nfc.mountType",
        });
      }

      const contentType = input.nfc.contentType ?? "website";
      const needsUrl = contentTypeNeedsUrl(contentType);
      const destMode = input.nfc.destinationMode ?? "same";

      if (needsUrl && destMode === "same") {
        const urlIssue = validateNfcUrl(input.nfc.targetUrl);
        if (urlIssue) issues.push(urlIssue);
      }
      if (needsUrl && destMode === "individual") {
        const dests = input.nfc.destinations ?? [];
        if (dests.length !== input.quantity) {
          issues.push({
            code: "nfc_destination_count_mismatch",
            message: `Provide exactly ${input.quantity} NFC destinations. Got ${dests.length}.`,
            field: "nfc.destinations",
          });
        }
        dests.forEach((d, i) => {
          const urlIssue = validateNfcUrl(d);
          if (urlIssue) {
            issues.push({
              ...urlIssue,
              field: `nfc.destinations.${i}`,
              message: `NFC destination #${i + 1}: ${urlIssue.message}`,
            });
          }
        });
      }
    }
  }

  const complexity = false;
  const units = buildUnitsSnapshot(input);
  const nameEnabled = Boolean(np?.enabled);
  const finish = normalizeFinish(input.finish);
  const raiseMm = finishRaiseMm(finish);
  const artworkHeightMm =
    finish === "flat"
      ? 0
      : (input.artworkHeightMm ?? raiseMm);

  const snapshot = {
    productId: input.productId,
    productConfigurationId: input.productConfigurationId ?? null,
    designId: input.designId ?? null,
    text: nameEnabled
      ? (np?.mode === "same" ? (np.sharedName ?? "").trim() : text)
      : text,
    font: nameEnabled ? (np?.font ?? input.font) : input.font,
    palette: input.palette.slice(0, amsMax),
    size: input.size,
    shape: input.shape,
    holePlacement: input.holePlacement,
    holeDiameterMm: input.holeDiameterMm ?? 5,
    borderMm: input.borderMm ?? 3,
    finish,
    artworkHeightMm,
    regionOverrides: Object.fromEntries(
      Object.entries(input.regionOverrides ?? {}).map(([k, v]) => [
        k.toUpperCase(),
        Boolean(v),
      ]),
    ),
    maxColors: amsMax,
    quantity: input.quantity,
    namePersonalization: nameEnabled
      ? {
          enabled: true,
          mode: np!.mode,
          sharedName: np!.sharedName ?? "",
          names: expandNamesForQuantity(
            input.quantity,
            np!.mode,
            np!.sharedName ?? "",
            np!.names ?? [],
          ),
          font: np!.font ?? "Outfit",
          textColorHex: np!.textColorHex ?? "#1A1A1A",
          nameplateBgHex: np!.nameplateBgHex ?? "#F5F5F0",
        }
      : { enabled: false },
    nfc: {
      enabled: input.nfc.enabled,
      label: "Embedded NFC — Tap to Connect",
      targetUrl: input.nfc.enabled ? (input.nfc.targetUrl?.trim() ?? null) : null,
      mountType: input.nfc.enabled
        ? input.nfc.mountType === "none"
          ? "embedded"
          : input.nfc.mountType
        : "none",
      contentType: input.nfc.enabled ? (input.nfc.contentType ?? "website") : null,
      destinationMode: input.nfc.enabled
        ? (input.nfc.destinationMode ?? "same")
        : null,
      destinations: input.nfc.enabled
        ? units.map((u) => u.nfcDestination)
        : [],
    },
    units,
    notes,
    complexity,
    approvedAt: new Date().toISOString(),
  };

  return { ok: issues.length === 0, issues, complexity, snapshot };
}
