import { CUSTOM_QUOTE_MIN_QTY } from "@/config/pricing-2d";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import {
  groupedQuantities,
  identicalDesignKey,
} from "@/lib/pricing/design-groups";
import { quotePrice } from "@/lib/pricing/engine";
import {
  OWNER_TEST_ORDER_CENTS,
  ownerTestLineTotals,
} from "@/lib/pricing/owner-test-order";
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
      /** Identical-design quantity used to pick the bulk tier. */
      tierQuantity: number;
      tierName: string;
      unitPriceCents: number;
      nfcSurchargeCents: number;
      lineTotalCents: number;
    }
  | {
      ok: true;
      needsQuote: true;
      quantity: number;
      tierQuantity: number;
      lineTotalCents: 0;
    }
  | { ok: false; error: string; code: string };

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
  opts?: QuoteCartOptions & { tierQuantity?: number },
): LineQuote {
  const tierQuantity = opts?.tierQuantity ?? line.quantity;
  if (tierQuantity >= CUSTOM_QUOTE_MIN_QTY) {
    return {
      ok: true,
      needsQuote: true,
      quantity: line.quantity,
      tierQuantity,
      lineTotalCents: 0,
    };
  }
  const quoted = quotePrice([], {
    productId: DEFAULT_PRODUCT_ID,
    quantity: tierQuantity,
    nfcEnabled: line.nfcEnabled,
    complexity: false,
  });
  if (!quoted.ok) {
    return { ok: false, error: quoted.error, code: quoted.code };
  }
  const perUnit = quoted.quote.unitPriceCents + quoted.quote.nfcSurchargeCents;
  const catalog: LineQuote = {
    ok: true,
    needsQuote: false,
    quantity: line.quantity,
    tierQuantity,
    tierName: quoted.quote.tierName,
    unitPriceCents: quoted.quote.unitPriceCents,
    nfcSurchargeCents: quoted.quote.nfcSurchargeCents,
    lineTotalCents: perUnit * line.quantity,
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
  const groups = groupedQuantities(
    lines.map((line) => ({
      ...line,
      lineKey: line.id,
    })),
  );
  const priced = lines.map((line) => ({
    line,
    quote: quoteCartLine(line, {
      tierQuantity: groups.get(identicalDesignKey({ ...line, lineKey: line.id })) ?? line.quantity,
    }),
  }));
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

export function lineNeedsCustomQuote(
  line: CartLine,
  lines: CartLine[],
): boolean {
  const groups = groupedQuantities(
    lines.map((row) => ({ ...row, lineKey: row.id })),
  );
  const qty =
    groups.get(identicalDesignKey({ ...line, lineKey: line.id })) ?? line.quantity;
  return qty >= CUSTOM_QUOTE_MIN_QTY;
}
