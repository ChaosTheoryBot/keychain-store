import {
  CUSTOM_QUOTE_MIN_QTY,
  FALLBACK_2D_TIERS,
  NFC_SURCHARGE_CENTS,
} from "@/config/pricing-2d";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import { quotePrice } from "@/lib/pricing/engine";
import {
  OWNER_TEST_ORDER_CENTS,
  ownerTestLineTotals,
} from "@/lib/pricing/owner-test-order";
import type { PricingTierRow } from "@/lib/pricing/types";
import type { CartLine } from "./types";

export type QuoteCartOptions = {
  /** Signed-in owner. Display only — checkout re-prices from the session role. */
  ownerTest?: boolean;
};

export type LineQuote =
  | {
      ok: true;
      needsQuote: false;
      quantity: number;
      tierName: string;
      unitPriceCents: number;
      nfcSurchargeCents: number;
      lineTotalCents: number;
    }
  | {
      ok: true;
      needsQuote: true;
      quantity: number;
      lineTotalCents: 0;
    }
  | { ok: false; error: string; code: string };

function toTierRows(): PricingTierRow[] {
  return FALLBACK_2D_TIERS.map((t) => ({
    id: t.id,
    product_id: DEFAULT_PRODUCT_ID,
    name: t.name,
    min_qty: t.min_qty,
    max_qty: t.max_qty,
    unit_price_cents: t.unit_price_cents,
    nfc_surcharge_cents: NFC_SURCHARGE_CENTS,
    complexity_surcharge_cents: 0,
    sort_order: t.sort_order,
    is_active: true,
  }));
}

function ownerTestLineQuote(
  quote: Extract<LineQuote, { ok: true; needsQuote: false }>,
  lineTotalCents: number,
): LineQuote {
  return {
    ...quote,
    tierName: "Owner test order",
    unitPriceCents: lineTotalCents,
    nfcSurchargeCents: 0,
    lineTotalCents,
  };
}

export function quoteCartLine(
  line: Pick<CartLine, "quantity" | "nfcEnabled">,
  opts?: QuoteCartOptions,
): LineQuote {
  if (line.quantity >= CUSTOM_QUOTE_MIN_QTY) {
    return { ok: true, needsQuote: true, quantity: line.quantity, lineTotalCents: 0 };
  }
  const quoted = quotePrice(toTierRows(), {
    productId: DEFAULT_PRODUCT_ID,
    quantity: line.quantity,
    nfcEnabled: line.nfcEnabled,
    complexity: false,
  });
  if (!quoted.ok) {
    return { ok: false, error: quoted.error, code: quoted.code };
  }
  const catalog: LineQuote = {
    ok: true,
    needsQuote: false,
    quantity: quoted.quote.quantity,
    tierName: quoted.quote.tierName,
    unitPriceCents: quoted.quote.unitPriceCents,
    nfcSurchargeCents: quoted.quote.nfcSurchargeCents,
    lineTotalCents: quoted.quote.totalCents,
  };
  if (opts?.ownerTest) {
    return ownerTestLineQuote(catalog, OWNER_TEST_ORDER_CENTS);
  }
  return catalog;
}

export function quoteCart(
  lines: CartLine[],
  opts?: QuoteCartOptions,
): {
  lines: Array<{ line: CartLine; quote: LineQuote }>;
  needsCustomQuote: boolean;
  checkoutOk: boolean;
  subtotalCents: number;
} {
  const priced = lines.map((line) => ({ line, quote: quoteCartLine(line) }));
  const needsCustomQuote = priced.some(
    (p) => p.quote.ok && p.quote.needsQuote,
  );
  const checkoutOk =
    priced.length > 0 &&
    priced.every((p) => p.quote.ok && !p.quote.needsQuote);

  if (opts?.ownerTest && checkoutOk) {
    const payable = priced.filter(
      (p): p is { line: CartLine; quote: Extract<LineQuote, { ok: true; needsQuote: false }> } =>
        p.quote.ok && !p.quote.needsQuote,
    );
    const totals = ownerTestLineTotals(payable.length);
    let payableIndex = 0;
    for (const row of priced) {
      if (row.quote.ok && !row.quote.needsQuote) {
        row.quote = ownerTestLineQuote(row.quote, totals[payableIndex] ?? 0);
        payableIndex += 1;
      }
    }
  }

  const subtotalCents = priced.reduce((sum, p) => {
    if (p.quote.ok && !p.quote.needsQuote) return sum + p.quote.lineTotalCents;
    return sum;
  }, 0);
  return { lines: priced, needsCustomQuote, checkoutOk, subtotalCents };
}
