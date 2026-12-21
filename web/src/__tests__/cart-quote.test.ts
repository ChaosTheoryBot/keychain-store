import { describe, expect, it } from "vitest";
import { quoteCart, quoteCartLine } from "@/lib/cart/quote-lines";
import { mergeCarts, parseCart } from "@/lib/cart/storage";
import type { CartLine } from "@/lib/cart/types";
import { NFC_SURCHARGE_CENTS } from "@/config/pricing-2d";

function line(partial: Partial<CartLine> & { id: string; quantity: number }): CartLine {
  return {
    designId: "11111111-1111-1111-1111-111111111101",
    previewUrl: null,
    nfcEnabled: false,
    nfcUrl: "",
    notes: "",
    shape: "contour",
    cornerRoundness: 0.35,
    holePlacement: "top",
    addedAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

describe("cart line quoting", () => {
  it("prices tiers per line quantity", () => {
    const a = quoteCartLine({ quantity: 3, nfcEnabled: false });
    const b = quoteCartLine({ quantity: 10, nfcEnabled: false });
    expect(a.ok && !a.needsQuote && a.unitPriceCents).toBe(1499);
    expect(b.ok && !b.needsQuote && b.unitPriceCents).toBe(999);
  });

  it("adds NFC $3 per keychain on the line", () => {
    const q = quoteCartLine({ quantity: 2, nfcEnabled: true });
    expect(q.ok && !q.needsQuote).toBe(true);
    if (q.ok && !q.needsQuote) {
      expect(q.nfcSurchargeCents).toBe(NFC_SURCHARGE_CENTS);
      expect(q.lineTotalCents).toBe(2 * (1499 + NFC_SURCHARGE_CENTS));
    }
  });

  it("flags 100+ as custom quote per line", () => {
    const q = quoteCartLine({ quantity: 100, nfcEnabled: true });
    expect(q.ok && q.needsQuote).toBe(true);
  });

  it("sums multi-line cart and detects quote lines", () => {
    const cart = quoteCart([
      line({ id: "a", quantity: 2, nfcEnabled: false }),
      line({ id: "b", quantity: 100, nfcEnabled: false }),
    ]);
    expect(cart.needsCustomQuote).toBe(true);
    expect(cart.checkoutOk).toBe(false);
    expect(cart.subtotalCents).toBe(2 * 1499);
  });

  it("keeps the default one-keychain cart at $14.99", () => {
    const cart = quoteCart([line({ id: "solo", quantity: 1 })]);
    expect(cart.subtotalCents).toBe(1499);
  });
});

describe("cart storage merge", () => {
  it("parses and merges by line id after sign-in", () => {
    const a = parseCart({
      version: 1,
      lines: [line({ id: "1", quantity: 1 })],
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const b = parseCart({
      version: 1,
      lines: [
        line({ id: "1", quantity: 5 }),
        line({ id: "2", quantity: 3 }),
      ],
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const merged = mergeCarts(a, b);
    expect(merged.lines).toHaveLength(2);
    expect(merged.lines.find((l) => l.id === "1")?.quantity).toBe(5);
  });

  it("keeps the chosen corner loop on a stored cart line", () => {
    const parsed = parseCart({
      version: 1,
      lines: [
        line({ id: "corner", quantity: 1, holePlacement: "bottom_left" }),
      ],
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(parsed.lines[0]?.holePlacement).toBe("bottom_left");
  });

  it("maps a legacy corner loop to the top-right corner", () => {
    const parsed = parseCart({
      version: 1,
      lines: [
        {
          ...line({ id: "legacy", quantity: 1 }),
          holePlacement: "corner" as CartLine["holePlacement"],
        },
      ],
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(parsed.lines[0]?.holePlacement).toBe("top_right");
  });
});
