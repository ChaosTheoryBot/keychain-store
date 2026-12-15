import type { Metadata } from "next";
import Link from "next/link";
import {
  LegalDoc,
  LegalDraftBanner,
} from "@/components/legal/legal-doc";
import { brand } from "@/config/brand";

export const metadata: Metadata = {
  title: "Shipping Policy",
};

export default function ShippingPage() {
  return (
    <LegalDoc
      title="Shipping & Delivery Policy"
      updated="December 14, 2026"
      banner={
        <LegalDraftBanner>
          <strong>Draft — needs owner confirmation.</strong> Replace production
          and transit time estimates below if your real lead times differ.
        </LegalDraftBanner>
      }
    >
      <section>
        <h2>Where we ship</h2>
        <p>
          We currently accept shipping addresses in the United States and Canada
          at self-serve checkout. If you need another destination, email{" "}
          <a
            href={`mailto:${brand.supportEmail}`}
            className="text-accent underline-offset-2 hover:underline"
          >
            {brand.supportEmail}
          </a>{" "}
          before ordering.
        </p>
      </section>
      <section>
        <h2>Production before shipping</h2>
        <p>
          Keychains are made to order. We start production after payment is
          confirmed. Typical production time is about 3–10 business days after
          payment, depending on quantity, design complexity, and queue. Large or
          custom-quote orders may take longer — we will confirm timing when we
          reply to a quote request.
        </p>
      </section>
      <section>
        <h2>Shipping method &amp; cost</h2>
        <p>
          Shipping is calculated and shown separately from product subtotals
          when applicable. Carrier and service level may vary by destination and
          package size. Tracking information is added to your order once a label
          is created.
        </p>
      </section>
      <section>
        <h2>Delivery estimates</h2>
        <p>
          After an order ships, domestic U.S. transit is often about 2–7
          business days; Canada may take longer. These are estimates, not
          guarantees. Weather, carrier delays, and customs (when applicable) can
          extend delivery.
        </p>
      </section>
      <section>
        <h2>Address accuracy</h2>
        <p>
          You are responsible for providing a complete, accurate shipping
          address at checkout. We are not responsible for delays or loss caused
          by incorrect addresses you supply.
        </p>
      </section>
      <section>
        <h2>Ship-from / mailing address</h2>
        <p>
          Packages ship from our production location. Public mailing details
          (for correspondence and carrier labels — not a product-return
          program):
        </p>
        <p className="rounded-xl border border-border bg-warm-wash px-4 py-3 text-sm text-charcoal">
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
          <br />
          {brand.supportEmail}
        </p>
        <p className="text-sm">
          Questions:{" "}
          <Link href="/contact" className="text-accent underline-offset-2 hover:underline">
            Contact
          </Link>
          .
        </p>
      </section>
    </LegalDoc>
  );
}
