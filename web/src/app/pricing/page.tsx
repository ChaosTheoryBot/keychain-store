import type { Metadata } from "next";
import Link from "next/link";
import {
  CUSTOM_QUOTE_MIN_QTY,
  FALLBACK_2D_TIERS,
  NFC_SURCHARGE_CENTS,
  RUSH_MANUFACTURING_PERCENT,
  formatTierRange,
  formatUsd,
  nfcEnabledUnitPriceCents,
} from "@/config/pricing-2d";
import { brand } from "@/config/brand";
import { PricingCalculator } from "@/components/pricing/pricing-calculator";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Custom keychain quantity pricing, NFC upgrade, and bulk quote thresholds.",
};

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
        {brand.name}
      </p>
      <h1 className="mt-3 font-display text-3xl font-semibold text-charcoal">
        Product &amp; pricing
      </h1>
      <p className="mt-4 text-muted">
        We sell custom, made-to-order keychains printed from flat 2D artwork you
        create in our Design Studio or upload. Each cart line is one design with
        a quantity; every keychain in that line is identical. Add another line
        for a different design. Bulk discounts apply only to identical designs.
      </p>

      <section className="mt-10">
        <h2 className="font-display text-xl font-semibold text-charcoal">
          Quantity tiers (USD per keychain)
        </h2>
        <p className="mt-2 text-sm text-muted">
          The quantity of one identical design sets the base price of every unit
          in that design. Checkout recomputes prices on the server — client
          amounts are not used for payment. Shipping and sales tax are
          calculated separately.
        </p>
        <div className="mt-6 overflow-x-auto rounded-xl border border-border">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-warm-wash text-charcoal">
              <tr>
                <th className="px-4 py-3 font-semibold">Quantity</th>
                <th className="px-4 py-3 font-semibold">Standard</th>
                <th className="px-4 py-3 font-semibold">NFC Enabled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-muted">
              {FALLBACK_2D_TIERS.map((tier) => (
                <tr key={tier.id}>
                  <td className="px-4 py-3">{formatTierRange(tier)}</td>
                  <td className="px-4 py-3 font-medium text-charcoal">
                    {formatUsd(tier.unit_price_cents)}
                  </td>
                  <td className="px-4 py-3 font-medium text-charcoal">
                    {formatUsd(nfcEnabledUnitPriceCents(tier.unit_price_cents))}
                  </td>
                </tr>
              ))}
              <tr>
                <td className="px-4 py-3">{CUSTOM_QUOTE_MIN_QTY}+</td>
                <td className="px-4 py-3 font-medium text-charcoal" colSpan={2}>
                  Custom quote (no self-serve checkout)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <PricingCalculator />

      <section className="mt-10">
        <h2 className="font-display text-xl font-semibold text-charcoal">
          What is included
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-muted">
          <li>Standard keyring hardware: included</li>
          <li>Standard design customization: included</li>
          <li>
            Embedded NFC tag: +{formatUsd(NFC_SURCHARGE_CENTS)} per keychain
          </li>
          <li>
            Rush manufacturing: +{RUSH_MANUFACTURING_PERCENT}%, subject to
            approval
          </li>
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="font-display text-xl font-semibold text-charcoal">
          Identical designs
        </h2>
        <p className="mt-2 text-muted">
          Any change to names, lettering, colors, logos, dimensions, or geometry
          is a separate design. Each unique design qualifies for quantity
          discounts on its own. Quantities from different designs are not
          combined for bulk pricing.
        </p>
      </section>

      <section className="mt-10">
        <h2 className="font-display text-xl font-semibold text-charcoal">
          NFC upgrade
        </h2>
        <p className="mt-2 text-muted">
          Optional NFC is a flat {formatUsd(NFC_SURCHARGE_CENTS)} per keychain.
          The NFC Enabled price is the standard tier plus{" "}
          {formatUsd(NFC_SURCHARGE_CENTS)}. You provide an https:// destination
          URL for the tag.
        </p>
      </section>

      <section className="mt-10">
        <h2 className="font-display text-xl font-semibold text-charcoal">
          Shipping
        </h2>
        <p className="mt-2 text-muted">
          Shipping is handled separately from the product subtotal. See our{" "}
          <Link
            href="/shipping"
            className="text-accent underline-offset-2 hover:underline"
          >
            Shipping Policy
          </Link>{" "}
          for destinations, production timing, and delivery estimates.
        </p>
      </section>

      <section className="mt-10">
        <h2 className="font-display text-xl font-semibold text-charcoal">
          Custom made, all sales final
        </h2>
        <p className="mt-2 text-muted">
          Every keychain is made to order and non-returnable. There are no
          returns or refunds; all sales are final. Review your design preview
          and NFC URL before paying. Full policy:{" "}
          <Link
            href="/refunds"
            className="text-accent underline-offset-2 hover:underline"
          >
            Returns &amp; Refunds
          </Link>
          .
        </p>
      </section>

      <div className="mt-12 flex flex-wrap gap-3">
        <Link
          href="/studio"
          className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover"
        >
          Start a design
        </Link>
        <Link
          href="/contact"
          className="rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-charcoal"
        >
          Contact for 250+ quotes
        </Link>
      </div>
    </div>
  );
}
