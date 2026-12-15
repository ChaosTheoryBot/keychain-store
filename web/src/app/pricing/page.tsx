import type { Metadata } from "next";
import Link from "next/link";
import {
  CUSTOM_QUOTE_MIN_QTY,
  FALLBACK_2D_TIERS,
  NFC_SURCHARGE_CENTS,
  formatUsd,
} from "@/config/pricing-2d";
import { brand } from "@/config/brand";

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
        for a different design.
      </p>

      <section className="mt-10">
        <h2 className="font-display text-xl font-semibold text-charcoal">
          Quantity tiers (USD)
        </h2>
        <p className="mt-2 text-sm text-muted">
          Unit price is based on the quantity on that cart line. Checkout
          recomputes prices on the server — client-displayed amounts are not
          trusted for payment.
        </p>
        <div className="mt-6 overflow-x-auto rounded-xl border border-border">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-warm-wash text-charcoal">
              <tr>
                <th className="px-4 py-3 font-semibold">Quantity</th>
                <th className="px-4 py-3 font-semibold">Unit price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-muted">
              {FALLBACK_2D_TIERS.map((tier) => (
                <tr key={tier.id}>
                  <td className="px-4 py-3">{tier.name}</td>
                  <td className="px-4 py-3 font-medium text-charcoal">
                    {formatUsd(tier.unit_price_cents)}
                  </td>
                </tr>
              ))}
              <tr>
                <td className="px-4 py-3">{CUSTOM_QUOTE_MIN_QTY}+</td>
                <td className="px-4 py-3 font-medium text-charcoal">
                  Custom quote (no self-serve checkout)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-10">
        <h2 className="font-display text-xl font-semibold text-charcoal">
          NFC upgrade
        </h2>
        <p className="mt-2 text-muted">
          Optional NFC is a flat {formatUsd(NFC_SURCHARGE_CENTS)} per keychain on
          lines that enable it. You provide an https:// destination URL for the
          tag.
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
          Contact for 100+ quotes
        </Link>
      </div>
    </div>
  );
}
