/** One cart line = identical keychains (one design, qty, NFC). */

export type CartLine = {
  id: string;
  designId: string;
  previewUrl: string | null;
  quantity: number;
  nfcEnabled: boolean;
  nfcUrl: string;
  notes: string;
  /** Contour die-cut or Shape rounded rect. */
  shape: "contour" | "shape";
  /** 0–1, Shape mode only. */
  cornerRoundness: number;
  /** Hanging loop side, including a corner. */
  holePlacement: "top" | "left" | "right" | "bottom" | "corner";
  addedAt: string;
};

export type CartState = {
  version: 1;
  lines: CartLine[];
  updatedAt: string;
};

export const CART_STORAGE_KEY = "ck_cart_v1";
