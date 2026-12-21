"use client";

import {
  CUSTOM_QUOTE_MIN_QTY,
  FALLBACK_2D_TIERS,
  NFC_SURCHARGE_CENTS,
  formatTierRange,
  formatUsd,
  nfcEnabledUnitPriceCents,
  pickFallbackTier,
} from "@/config/pricing-2d";
import type { LineQuote } from "@/lib/cart/quote-lines";

type Props = {
  quantity: number;
  nfcEnabled: boolean;
  quote: LineQuote;
  compact?: boolean;
  /** Owner test checkout: show the $0.50 order price, not catalog tiers. */
  ownerTest?: boolean;
  /** Identical-design quantity used for the bulk tier. Defaults to this line. */
  tierQuantity?: number;
};

/** How many more identical units to reach the next cheaper tier (or 250+ quote). */
export function nextTierNudge(quantity: number): {
  add: number;
  label: string;
} | null {
  if (quantity < 1) return null;
  if (quantity >= CUSTOM_QUOTE_MIN_QTY) return null;
  const current = pickFallbackTier(quantity);
  const next = FALLBACK_2D_TIERS.find((t) => t.min_qty > quantity);
  if (next) {
    const add = next.min_qty - quantity;
    return {
      add,
      label: `Add ${add} more identical keychain${add === 1 ? "" : "s"} to drop to ${formatUsd(next.unit_price_cents)} each`,
    };
  }
  const add = CUSTOM_QUOTE_MIN_QTY - quantity;
  if (add > 0 && current) {
    return {
      add,
      label: `Add ${add} more identical keychain${add === 1 ? "" : "s"} for a custom 250+ quote`,
    };
  }
  return null;
}

export function PricingSummary({
  quantity,
  nfcEnabled,
  quote,
  compact = false,
  ownerTest = false,
  tierQuantity,
}: Props) {
  const groupedQty = tierQuantity ?? (quote.ok ? quote.tierQuantity : quantity);
  const active = pickFallbackTier(groupedQty);
  const nudge = nextTierNudge(groupedQty);
  const needsQuote = groupedQty >= CUSTOM_QUOTE_MIN_QTY;

  if (ownerTest && quote.ok && !quote.needsQuote) {
    return (
      <div className={compact ? "space-y-3" : "space-y-4"}>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
            Price
          </p>
          <dl className="mt-2 space-y-1 text-sm text-charcoal">
            <div className="flex justify-between gap-3 border-t border-border pt-2 text-base font-semibold">
              <dt>Owner test order</dt>
              <dd>{formatUsd(quote.lineTotalCents)}</dd>
            </div>
          </dl>
          <p className="mt-2 text-xs text-muted">
            Owner checkout totals $0.50. Customer prices are unchanged.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
          Price
        </p>
        {needsQuote ? (
          <p className="mt-2 text-sm text-charcoal">
            250+ identical keychains — we&apos;ll send a custom quote for this
            design.
            {nfcEnabled
              ? ` NFC is ${formatUsd(NFC_SURCHARGE_CENTS)} each if included.`
              : ""}
          </p>
        ) : quote.ok && !quote.needsQuote ? (
          <dl className="mt-2 space-y-1 text-sm text-charcoal">
            <div className="flex justify-between gap-3">
              <dt>
                {formatUsd(quote.unitPriceCents)} each
                {active ? ` · ${active.name}` : ""}
                {groupedQty !== quantity
                  ? ` · ${groupedQty} identical`
                  : ""}
              </dt>
              <dd className="font-medium">
                {formatUsd(quote.unitPriceCents * quote.quantity)}
              </dd>
            </div>
            {nfcEnabled ? (
              <div className="flex justify-between gap-3">
                <dt>
                  NFC {formatUsd(NFC_SURCHARGE_CENTS)} × {quantity}
                </dt>
                <dd>
                  {formatUsd(NFC_SURCHARGE_CENTS * quantity)}
                </dd>
              </div>
            ) : null}
            {active ? (
              <div className="flex justify-between gap-3 text-muted">
                <dt>Quantity discount</dt>
                <dd>
                  {active.min_qty === 1
                    ? "None at qty 1"
                    : `${formatUsd(FALLBACK_2D_TIERS[0]!.unit_price_cents - active.unit_price_cents)} off each vs qty 1`}
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-3 border-t border-border pt-2 text-base font-semibold">
              <dt>Line total</dt>
              <dd>{formatUsd(quote.lineTotalCents)}</dd>
            </div>
          </dl>
        ) : (
          <p className="mt-2 text-sm text-red-700">
            {!quote.ok ? quote.error : "Unable to quote"}
          </p>
        )}
        {nudge && !needsQuote ? (
          <p className="mt-2 text-xs font-medium text-accent">{nudge.label}</p>
        ) : null}
      </div>

      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
          Quantity tiers
        </p>
        <ul className="mt-2 divide-y divide-border overflow-hidden rounded-xl border border-border text-sm">
          {FALLBACK_2D_TIERS.map((t) => {
            const isActive =
              !needsQuote &&
              groupedQty >= t.min_qty &&
              (t.max_qty === null || groupedQty <= t.max_qty);
            const unit = nfcEnabled
              ? nfcEnabledUnitPriceCents(t.unit_price_cents)
              : t.unit_price_cents;
            return (
              <li
                key={t.id}
                className={`flex items-center justify-between gap-3 px-3 py-2 ${
                  isActive
                    ? "bg-accent/10 font-semibold text-charcoal"
                    : "bg-background-elevated text-muted"
                }`}
              >
                <span>
                  {formatTierRange(t)}
                  {isActive ? " · your tier" : ""}
                </span>
                <span>{formatUsd(unit)}</span>
              </li>
            );
          })}
          <li
            className={`flex items-center justify-between gap-3 px-3 py-2 ${
              needsQuote
                ? "bg-accent/10 font-semibold text-charcoal"
                : "bg-background-elevated text-muted"
            }`}
          >
            <span>250+{needsQuote ? " · your tier" : ""}</span>
            <span>Custom quote</span>
          </li>
        </ul>
        <p className="mt-2 text-xs text-muted">
          Bulk prices apply to identical designs only. NFC is{" "}
          {formatUsd(NFC_SURCHARGE_CENTS)} each and is not discounted.
        </p>
      </div>
    </div>
  );
}
