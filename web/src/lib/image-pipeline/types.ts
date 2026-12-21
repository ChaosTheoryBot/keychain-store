export type RgbaColor = { r: number; g: number; b: number; a?: number };

export type FilamentColor = {
  id: string;
  colorName: string;
  colorHex: string;
  brand?: string;
};

export type MappedColor = {
  hex: string;
  filamentId: string | null;
  filamentName: string | null;
  pixelCount: number;
};

export type PipelineWarning =
  | { code: "too_many_colors"; message: string; detail: { count: number; max: number } }
  | { code: "fine_detail"; message: string; detail: { edgeRatio: number } }
  | { code: "unmapped_color"; message: string; detail: { hex: string } }
  | { code: "low_contrast"; message: string }
  | {
      code: "gaps_closed" | "narrow_gaps" | "features_thickened" | "strokes_below_tolerance";
      message: string;
      detail?: { toleranceMm?: number; pixelsChanged?: number };
    }
  | { code: "background_ambiguous"; message: string }
  | { code: "logo_preserved"; message: string }
  | { code: "logo_simplified"; message: string }
  | { code: "background_removed"; message: string }
  | { code: "trademarks_removed"; message: string };

export type ManufacturableArtwork = {
  width: number;
  height: number;
  /** Quantized RGBA after bg removal + simplification. */
  rgba: Uint8Array;
  /** PNG bytes of manufacturable artwork. */
  png: Buffer;
  colors: MappedColor[];
  maxColors: number;
  warnings: PipelineWarning[];
  backgroundRemoved: boolean;
};
