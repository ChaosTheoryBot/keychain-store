"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  mergeCarts,
  newCartLineId,
  readCartFromStorage,
  writeCartToStorage,
} from "@/lib/cart/storage";
import type { CartLine, CartState } from "@/lib/cart/types";
import { normalizeLoopSide } from "@/lib/preview/plate-geometry";

type AddLineInput = {
  designId: string;
  previewUrl?: string | null;
  quantity: number;
  nfcEnabled: boolean;
  nfcUrl?: string;
  notes?: string;
  shape?: "contour" | "shape";
  cornerRoundness?: number;
  holePlacement?:
    | "top"
    | "left"
    | "right"
    | "bottom"
    | "top_left"
    | "top_right"
    | "bottom_left"
    | "bottom_right"
    | "corner";
};

type CartContextValue = {
  lines: CartLine[];
  count: number;
  ready: boolean;
  addLine: (input: AddLineInput) => CartLine;
  updateLine: (id: string, patch: Partial<Pick<CartLine, "quantity" | "nfcEnabled" | "nfcUrl" | "notes">>) => void;
  removeLine: (id: string) => void;
  clearCart: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartState>({
    version: 1,
    lines: [],
    updatedAt: new Date(0).toISOString(),
  });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = readCartFromStorage();
    setCart(stored);
    setReady(true);

    function onStorage(e: StorageEvent) {
      if (e.key !== "ck_cart_v1") return;
      setCart(readCartFromStorage());
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const persist = useCallback((next: CartState) => {
    writeCartToStorage(next);
    setCart(next);
  }, []);

  const addLine = useCallback(
    (input: AddLineInput) => {
      const loop = normalizeLoopSide(input.holePlacement);
      const line: CartLine = {
        id: newCartLineId(),
        designId: input.designId,
        previewUrl: input.previewUrl ?? null,
        quantity: Math.max(1, Math.floor(input.quantity)),
        nfcEnabled: Boolean(input.nfcEnabled),
        nfcUrl: input.nfcUrl?.trim() ?? "",
        notes: input.notes?.trim() ?? "",
        shape: input.shape === "shape" ? "shape" : "contour",
        cornerRoundness: Math.min(
          1,
          Math.max(0, input.cornerRoundness ?? 0.35),
        ),
        holePlacement: loop,
        addedAt: new Date().toISOString(),
      };
      const current = readCartFromStorage();
      const next = {
        version: 1 as const,
        lines: [...current.lines, line],
        updatedAt: new Date().toISOString(),
      };
      persist(next);
      return line;
    },
    [persist],
  );

  const updateLine = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<CartLine, "quantity" | "nfcEnabled" | "nfcUrl" | "notes">
      >,
    ) => {
      const current = readCartFromStorage();
      const next = {
        version: 1 as const,
        lines: current.lines.map((line) => {
          if (line.id !== id) return line;
          return {
            ...line,
            ...patch,
            quantity:
              patch.quantity != null
                ? Math.max(1, Math.floor(patch.quantity))
                : line.quantity,
          };
        }),
        updatedAt: new Date().toISOString(),
      };
      persist(next);
    },
    [persist],
  );

  const removeLine = useCallback(
    (id: string) => {
      const current = readCartFromStorage();
      persist({
        version: 1,
        lines: current.lines.filter((l) => l.id !== id),
        updatedAt: new Date().toISOString(),
      });
    },
    [persist],
  );

  const clearCart = useCallback(() => {
    persist({ version: 1, lines: [], updatedAt: new Date().toISOString() });
  }, [persist]);

  // After login (new tab or soft nav), re-read so guest cart survives.
  useEffect(() => {
    if (!ready) return;
    const stored = readCartFromStorage();
    if (stored.lines.length && cart.lines.length) {
      const merged = mergeCarts(cart, stored);
      if (merged.lines.length !== cart.lines.length) {
        persist(merged);
      }
    }
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps -- one-shot after hydrate

  const value = useMemo<CartContextValue>(
    () => ({
      lines: cart.lines,
      count: cart.lines.length,
      ready,
      addLine,
      updateLine,
      removeLine,
      clearCart,
    }),
    [cart.lines, ready, addLine, updateLine, removeLine, clearCart],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error("useCart must be used within CartProvider");
  }
  return ctx;
}
