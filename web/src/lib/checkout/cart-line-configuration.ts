import {
  CATALOG_THICKNESS_MM,
  PRINT_DEFAULTS,
} from "@/config/print-defaults";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import { STORE_NOZZLE_MM } from "@/config/nozzle";

export type CheckoutLineInput = {
  designId?: string | null;
  quantity: number;
  nfcEnabled: boolean;
  nfcUrl?: string | null;
  notes?: string;
  shape?: "contour" | "shape" | string | null;
  cornerRoundness?: number | null;
  holePlacement?: "top" | "left" | "right" | "bottom" | string | null;
  nozzleMm?: number | null;
};

/**
 * Cart lines do not store size. Checkout fills the catalog print size:
 * overall footprint from the 2D defaults, body thickness from the live
 * catalog lock of exactly 4 mm.
 */
export function cartLineToConfiguration(
  line: CheckoutLineInput,
  shippingAddress: Record<string, unknown> | null,
): unknown {
  const shape = line.shape === "shape" ? "shape" : "contour";
  const holePlacement =
    line.holePlacement === "left" ||
    line.holePlacement === "right" ||
    line.holePlacement === "bottom"
      ? line.holePlacement
      : "top";
  const cornerRoundness = Math.min(
    1,
    Math.max(
      0,
      typeof line.cornerRoundness === "number" ? line.cornerRoundness : 0.35,
    ),
  );
  return {
    productId: DEFAULT_PRODUCT_ID,
    designId: line.designId ?? undefined,
    quantity: line.quantity,
    shape,
    holePlacement,
    cornerRoundness,
    size: {
      widthMm: PRINT_DEFAULTS.widthMm,
      heightMm: PRINT_DEFAULTS.heightMm,
      thicknessMm: CATALOG_THICKNESS_MM,
    },
    nfc: {
      enabled: Boolean(line.nfcEnabled),
      targetUrl: line.nfcEnabled ? (line.nfcUrl?.trim() ?? null) : null,
      mountType: "surface",
    },
    notes: line.notes?.trim() || undefined,
    shippingAddress: shippingAddress ?? undefined,
    pivot: "2d_makerworld",
    text: "",
    nozzleMm: STORE_NOZZLE_MM,
  };
}
