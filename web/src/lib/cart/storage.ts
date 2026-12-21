import { normalizeLoopSide } from "@/lib/preview/plate-geometry";
import {
  CART_STORAGE_KEY,
  type CartLine,
  type CartState,
} from "./types";

function emptyCart(): CartState {
  return { version: 1, lines: [], updatedAt: new Date().toISOString() };
}

function isCartLine(value: unknown): value is CartLine {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.designId === "string" &&
    (v.previewUrl === null || typeof v.previewUrl === "string") &&
    typeof v.quantity === "number" &&
    typeof v.nfcEnabled === "boolean" &&
    typeof v.nfcUrl === "string" &&
    typeof v.notes === "string"
  );
}

function normalizeShape(raw: unknown): CartLine["shape"] {
  return raw === "shape" ? "shape" : "contour";
}

function normalizeLoop(raw: unknown): CartLine["holePlacement"] {
  return normalizeLoopSide(typeof raw === "string" ? raw : "top");
}

export function parseCart(raw: unknown): CartState {
  if (!raw || typeof raw !== "object") return emptyCart();
  const o = raw as Record<string, unknown>;
  if (o.version !== 1 || !Array.isArray(o.lines)) return emptyCart();
  const lines = o.lines.filter(isCartLine).map((line) => {
    const raw = line as CartLine & Record<string, unknown>;
    return {
      ...line,
      quantity: Math.max(1, Math.floor(line.quantity)),
      nfcUrl: line.nfcUrl ?? "",
      notes: line.notes ?? "",
      previewUrl: line.previewUrl ?? null,
      shape: normalizeShape(raw.shape),
      cornerRoundness: Math.min(
        1,
        Math.max(
          0,
          typeof raw.cornerRoundness === "number" ? raw.cornerRoundness : 0.35,
        ),
      ),
      holePlacement: normalizeLoop(raw.holePlacement),
      addedAt:
        typeof line.addedAt === "string"
          ? line.addedAt
          : new Date().toISOString(),
    };
  });
  return {
    version: 1,
    lines,
    updatedAt:
      typeof o.updatedAt === "string" ? o.updatedAt : new Date().toISOString(),
  };
}

export function readCartFromStorage(): CartState {
  if (typeof window === "undefined") return emptyCart();
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return emptyCart();
    return parseCart(JSON.parse(raw));
  } catch {
    return emptyCart();
  }
}

export function writeCartToStorage(cart: CartState): void {
  if (typeof window === "undefined") return;
  const next: CartState = {
    version: 1,
    lines: cart.lines,
    updatedAt: new Date().toISOString(),
  };
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(next));
}

/** Merge guest cart with any existing storage after sign-in (union by line id). */
export function mergeCarts(a: CartState, b: CartState): CartState {
  const byId = new Map<string, CartLine>();
  for (const line of [...a.lines, ...b.lines]) {
    byId.set(line.id, line);
  }
  return {
    version: 1,
    lines: Array.from(byId.values()).sort((x, y) =>
      x.addedAt.localeCompare(y.addedAt),
    ),
    updatedAt: new Date().toISOString(),
  };
}

export function newCartLineId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `line-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}
