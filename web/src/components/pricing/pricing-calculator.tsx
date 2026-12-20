"use client";

import { useMemo, useState } from "react";
import { quoteCartLine } from "@/lib/cart/quote-lines";
import { QuantityChooser } from "@/components/ui/quantity-chooser";
import { PricingSummary } from "@/components/ui/pricing-summary";
import { NFC_SURCHARGE_CENTS, formatUsd } from "@/config/pricing-2d";

export function PricingCalculator() {
  const [quantity, setQuantity] = useState(1);
  const [nfcEnabled, setNfcEnabled] = useState(false);
  const quote = useMemo(
    () => quoteCartLine({ quantity, nfcEnabled }),
    [quantity, nfcEnabled],
  );

  return (
    <section className="mt-10 rounded-2xl border border-border bg-background-elevated p-5">
      <h2 className="font-display text-xl font-semibold text-charcoal">
        Pricing calculator
      </h2>
      <p className="mt-2 text-sm text-muted">
        Price one identical design. Change quantity or NFC to update the unit
        price, discount, and subtotal. A different name, lettering, color, logo,
        size, or shape is a separate design.
      </p>
      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div>
            <p className="text-sm font-medium text-charcoal">
              Quantity of this design
            </p>
            <div className="mt-2">
              <QuantityChooser value={quantity} onChange={setQuantity} />
            </div>
          </div>
          <label className="flex items-start gap-3 text-sm font-medium text-charcoal">
            <input
              type="checkbox"
              checked={nfcEnabled}
              onChange={(e) => setNfcEnabled(e.target.checked)}
              className="mt-1 h-5 w-5 accent-[var(--accent)]"
            />
            <span>
              NFC tag (+{formatUsd(NFC_SURCHARGE_CENTS)} each)
            </span>
          </label>
        </div>
        <PricingSummary
          quantity={quantity}
          nfcEnabled={nfcEnabled}
          quote={quote}
        />
      </div>
    </section>
  );
}
