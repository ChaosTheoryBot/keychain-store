import type { Metadata } from "next";
import Link from "next/link";
import {
  LegalDoc,
  LegalDraftBanner,
} from "@/components/legal/legal-doc";
import { brand } from "@/config/brand";

export const metadata: Metadata = {
  title: "Terms of Service",
};

export default function TermsPage() {
  return (
    <LegalDoc
      title="Terms of Service"
      updated="December 14, 2026"
      banner={
        <LegalDraftBanner>
          <strong>Draft — needs legal review.</strong> These terms are a working
          draft for our storefront. Have counsel review before accepting real
          customer orders at scale.
        </LegalDraftBanner>
      }
    >
      <section>
        <h2>Agreement</h2>
        <p>
          By using {brand.name} (&quot;we,&quot; &quot;us,&quot; or
          &quot;our&quot;), you agree to these Terms of Service. If you do not
          agree, do not use the service.
        </p>
      </section>
      <section>
        <h2>What we sell</h2>
        <p>
          We sell custom, made-to-order keychains manufactured from flat 2D
          artwork you create or upload in our Design Studio. Optional NFC
          upgrades and quantity tiers are described on our{" "}
          <Link href="/pricing" className="text-accent underline-offset-2 hover:underline">
            Pricing
          </Link>{" "}
          page. Orders of 100 or more keychains on a single line require a custom
          quote and are not paid through self-serve checkout.
        </p>
      </section>
      <section>
        <h2>Your content &amp; rights</h2>
        <p>
          You confirm you have the rights to upload photos, logos, and artwork
          you submit, and that content is not illegal or prohibited. You grant
          us a limited license to use that content solely to produce, fulfill,
          and support your order.
        </p>
      </section>
      <section>
        <h2>Orders &amp; payment</h2>
        <p>
          Prices shown at checkout are calculated on our servers from your cart
          (quantity tiers and NFC surcharges). Payment is processed by Stripe.
          We begin production after payment is verified server-side. We do not
          store full card numbers.
        </p>
      </section>
      <section>
        <h2>Shipping &amp; all sales final</h2>
        <p>
          Shipping and delivery terms are described in our{" "}
          <Link href="/shipping" className="text-accent underline-offset-2 hover:underline">
            Shipping Policy
          </Link>
          . Every item is custom-made to order. There are no returns or refunds;
          all sales are final. Order accuracy (design preview, options, and NFC
          URL) is your responsibility before payment. Details are in our{" "}
          <Link href="/refunds" className="text-accent underline-offset-2 hover:underline">
            Returns &amp; Refunds
          </Link>{" "}
          policy.
        </p>
      </section>
      <section>
        <h2>Limitation of liability</h2>
        <p>
          To the fullest extent permitted by law, {brand.name} is not liable for
          indirect or consequential damages arising from use of the service. This
          clause must be reviewed by counsel before launch.
        </p>
      </section>
      <section>
        <h2>Contact</h2>
        <p>
          Questions about these terms:{" "}
          <a
            href={`mailto:${brand.supportEmail}`}
            className="text-accent underline-offset-2 hover:underline"
          >
            {brand.supportEmail}
          </a>
          . See also our{" "}
          <Link href="/contact" className="text-accent underline-offset-2 hover:underline">
            Contact
          </Link>{" "}
          page.
        </p>
      </section>
    </LegalDoc>
  );
}
