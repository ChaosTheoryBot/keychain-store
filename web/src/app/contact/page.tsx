import type { Metadata } from "next";
import Link from "next/link";
import { brand } from "@/config/brand";

export const metadata: Metadata = {
  title: "Contact",
};

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
        {brand.name}
      </p>
      <h1 className="mt-3 font-display text-3xl font-semibold text-charcoal">
        Contact us
      </h1>
      <p className="mt-4 text-muted">
        We make custom keychains from designs you create or upload. Reach us for
        order help, bulk quotes (250+ of one design), or general questions. Products are made
        to order — all sales are final (see{" "}
        <Link href="/refunds" className="text-accent underline-offset-2 hover:underline">
          Returns &amp; Refunds
        </Link>
        ).
      </p>

      <div className="mt-10 space-y-8">
        <section className="rounded-xl border border-border bg-warm-wash px-5 py-5">
          <h2 className="font-display text-lg font-semibold text-charcoal">
            Email
          </h2>
          <p className="mt-2 text-muted">
            <a
              href={`mailto:${brand.supportEmail}`}
              className="text-lg font-semibold text-accent underline-offset-2 hover:underline"
            >
              {brand.supportEmail}
            </a>
          </p>
          <p className="mt-2 text-sm text-soft-gray">
            Include your order ID when writing about an existing purchase.
          </p>
        </section>

        <section>
          <h2 className="font-display text-lg font-semibold text-charcoal">
            Mailing / business address
          </h2>
          <p className="mt-2 text-sm text-muted">
            {brand.business.legalName}
            <br />
            {brand.business.addressLine1}
            {brand.business.addressLine2 ? (
              <>
                <br />
                {brand.business.addressLine2}
              </>
            ) : null}
            <br />
            {brand.business.cityStatePostal}
            <br />
            {brand.business.country}
          </p>
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <strong>Placeholder:</strong> replace the address lines above in{" "}
            <code className="text-xs">brand.business</code> with our real
            mailing address before Stripe or customers rely on this page.
          </p>
        </section>

        <section>
          <h2 className="font-display text-lg font-semibold text-charcoal">
            Policies
          </h2>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted">
            <li>
              <Link href="/pricing" className="hover:text-charcoal">
                Pricing
              </Link>
            </li>
            <li>
              <Link href="/shipping" className="hover:text-charcoal">
                Shipping
              </Link>
            </li>
            <li>
              <Link href="/refunds" className="hover:text-charcoal">
                Returns &amp; Refunds
              </Link>
            </li>
            <li>
              <Link href="/terms" className="hover:text-charcoal">
                Terms
              </Link>
            </li>
            <li>
              <Link href="/privacy" className="hover:text-charcoal">
                Privacy
              </Link>
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
