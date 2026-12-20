import { PRINT_DEFAULTS, PRINT_LIMITS } from "@/config/print-defaults";
import {
  snapHexToInventory,
  type FilamentPaletteEntry,
} from "@/config/filament-inventory";
import { parseHexColor } from "@/lib/studio/design-analysis/defaults";
import type { LoopSide, ShapeMode } from "@/lib/preview/plate-geometry";

export const SHAPE_STYLES = [
  "natural_contour",
  "simplified_contour",
  "rounded_rectangle",
  "circle",
  "square",
] as const;

export type ShapeStyle = (typeof SHAPE_STYLES)[number];

export const SHAPE_STYLE_OPTIONS: { id: ShapeStyle; label: string }[] = [
  { id: "natural_contour", label: "Natural contour" },
  { id: "simplified_contour", label: "Simplified contour" },
  { id: "rounded_rectangle", label: "Rounded rectangle" },
  { id: "circle", label: "Circle" },
  { id: "square", label: "Square" },
];

export type EditorSettings = {
  sizeMm: number;
  contourThicknessMm: number;
  smoothness: number;
  backingColor: string;
  loopPosition: LoopSide;
  loopDiameterMm: number;
  bridgeThicknessMm: number;
  shapeStyle: ShapeStyle;
  /** 0 = square, 1 = circle. Used for rounded rectangle. */
  cornerRoundness: number;
  borderEnabled: boolean;
  borderColor: string;
};

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  sizeMm: PRINT_DEFAULTS.widthMm,
  contourThicknessMm: PRINT_DEFAULTS.borderMm,
  smoothness: 0.45,
  backingColor: "#1A1A1A",
  loopPosition: "top",
  loopDiameterMm: PRINT_DEFAULTS.holeDiameterMm,
  bridgeThicknessMm: PRINT_DEFAULTS.minBridgeWidthMm,
  shapeStyle: "natural_contour",
  cornerRoundness: 0.35,
  borderEnabled: false,
  borderColor: "#F5F5F0",
};

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function isShapeStyle(value: unknown): value is ShapeStyle {
  return SHAPE_STYLES.includes(value as ShapeStyle);
}

export function shapeModeFromStyle(style: ShapeStyle): ShapeMode {
  return style === "natural_contour" || style === "simplified_contour"
    ? "contour"
    : "shape";
}

export function roundnessFromStyle(
  style: ShapeStyle,
  fallback = 0.35,
): number {
  if (style === "square") return 0;
  if (style === "circle") return 1;
  if (style === "rounded_rectangle") return clamp(fallback, 0, 1);
  return fallback;
}

export function normalizeEditorSettings(
  input?: Partial<EditorSettings> | null,
  inventory?: readonly FilamentPaletteEntry[],
): EditorSettings {
  const style = isShapeStyle(input?.shapeStyle)
    ? input!.shapeStyle
    : DEFAULT_EDITOR_SETTINGS.shapeStyle;
  const loop =
    input?.loopPosition === "left" ||
    input?.loopPosition === "right" ||
    input?.loopPosition === "bottom" ||
    input?.loopPosition === "top"
      ? input.loopPosition
      : DEFAULT_EDITOR_SETTINGS.loopPosition;
  const parsed = parseHexColor(String(input?.backingColor ?? ""));
  return {
    sizeMm: clamp(
      Number(input?.sizeMm) || DEFAULT_EDITOR_SETTINGS.sizeMm,
      PRINT_LIMITS.minWidthMm,
      PRINT_LIMITS.maxWidthMm,
    ),
    contourThicknessMm: clamp(
      Number(input?.contourThicknessMm) || DEFAULT_EDITOR_SETTINGS.contourThicknessMm,
      PRINT_LIMITS.minBorderMm,
      PRINT_LIMITS.maxBorderMm,
    ),
    smoothness: clamp(
      typeof input?.smoothness === "number"
        ? input.smoothness
        : DEFAULT_EDITOR_SETTINGS.smoothness,
      0,
      1,
    ),
    backingColor: snapHexToInventory(
      parsed?.hex ?? DEFAULT_EDITOR_SETTINGS.backingColor,
      inventory,
    ),
    loopPosition: loop,
    loopDiameterMm: clamp(
      Number(input?.loopDiameterMm) || DEFAULT_EDITOR_SETTINGS.loopDiameterMm,
      4,
      8,
    ),
    bridgeThicknessMm: clamp(
      Number(input?.bridgeThicknessMm) || DEFAULT_EDITOR_SETTINGS.bridgeThicknessMm,
      PRINT_DEFAULTS.minBridgeWidthMm,
      8,
    ),
    shapeStyle: style,
    cornerRoundness: clamp(
      typeof input?.cornerRoundness === "number"
        ? input.cornerRoundness
        : DEFAULT_EDITOR_SETTINGS.cornerRoundness,
      0,
      1,
    ),
    borderEnabled: Boolean(input?.borderEnabled),
    borderColor: snapHexToInventory(
      parseHexColor(String(input?.borderColor ?? ""))?.hex ??
        DEFAULT_EDITOR_SETTINGS.borderColor,
      inventory,
    ),
  };
}

export function editorSettingsEqual(a: EditorSettings, b: EditorSettings): boolean {
  return (
    a.sizeMm === b.sizeMm &&
    a.contourThicknessMm === b.contourThicknessMm &&
    a.smoothness === b.smoothness &&
    a.backingColor === b.backingColor &&
    a.loopPosition === b.loopPosition &&
    a.loopDiameterMm === b.loopDiameterMm &&
    a.bridgeThicknessMm === b.bridgeThicknessMm &&
    a.shapeStyle === b.shapeStyle &&
    a.cornerRoundness === b.cornerRoundness &&
    a.borderEnabled === b.borderEnabled &&
    a.borderColor === b.borderColor
  );
}

export function seedEditorFromDecisions(
  decisions: {
    widthMm: number;
    contourOffsetMm: number;
    backingColor: { hex: string };
    loopPosition: LoopSide;
    loopInnerDiameterMm: number;
    bridgeWidthMm: number;
  },
  current?: Partial<EditorSettings> | null,
): EditorSettings {
  const base = normalizeEditorSettings(current);
  return normalizeEditorSettings({
    ...base,
    sizeMm: current?.sizeMm ?? decisions.widthMm,
    contourThicknessMm: current?.contourThicknessMm ?? decisions.contourOffsetMm,
    backingColor: current?.backingColor ?? decisions.backingColor.hex,
    loopPosition: current?.loopPosition ?? decisions.loopPosition,
    loopDiameterMm:
      current?.loopDiameterMm ?? DEFAULT_EDITOR_SETTINGS.loopDiameterMm,
    bridgeThicknessMm: current?.bridgeThicknessMm ?? decisions.bridgeWidthMm,
    shapeStyle: current?.shapeStyle ?? "natural_contour",
  });
}
