import type { Metadata } from "next";
import Link from "next/link";
import {
  LegalDoc,
  LegalDraftBanner,
} from "@/components/legal/legal-doc";
import { brand } from "@/config/brand";

export const metadata: Metadata = {
  title: "Privacy Policy",
};

export default function PrivacyPage() {
  return (
    <LegalDoc
      title="Privacy Policy"
      updated="December 14, 2026"
      banner={
        <LegalDraftBanner>
          <strong>Draft — needs legal review.</strong> This is a working privacy
          policy for our storefront. Do not treat it as legal advice or as a
          final policy until counsel reviews it.
        </LegalDraftBanner>
      }
    >
      <section>
        <h2>Who we are</h2>
        <p>
          {brand.name} (&quot;we,&quot; &quot;us,&quot; or &quot;our&quot;)
          operates a custom keychain storefront at {brand.domain}. Contact:{" "}
          <a
            href={`mailto:${brand.supportEmail}`}
            className="text-accent underline-offset-2 hover:underline"
          >
            {brand.supportEmail}
          </a>
          .
        </p>
      </section>
      <section>
        <h2>Data we collect</h2>
        <p>We may collect:</p>
        <ul>
          <li>Account email and authentication data</li>
          <li>Designs, uploads, and AI prompts you submit</li>
          <li>Order, shipping, and contact details</li>
          <li>
            Payment metadata from our processor (we do not store full card
            numbers)
          </li>
          <li>Basic technical logs needed to run and secure the service</li>
        </ul>
      </section>
      <section>
        <h2>How we use data</h2>
        <p>
          We use this information to create your account, generate manufacturable
          artwork, fulfill orders, provide support, prevent abuse, and improve
          the product. Customer photos and designs are private by default and are
          not made public without your action.
        </p>
      </section>
      <section>
        <h2>Sharing</h2>
        <p>
          We use processors such as hosting, database/auth, payment (Stripe), and
          email providers as needed to operate the service. We do not sell
          personal information.
        </p>
      </section>
      <section>
        <h2>Retention &amp; deletion</h2>
        <p>
          You may request account and data deletion by emailing{" "}
          {brand.supportEmail}. We retain records required for legal, tax, or
          fraud-prevention purposes as applicable.
        </p>
      </section>
      <section>
        <h2>Contact</h2>
        <p>
          Privacy questions:{" "}
          <a
            href={`mailto:${brand.supportEmail}`}
            className="text-accent underline-offset-2 hover:underline"
          >
            {brand.supportEmail}
          </a>
          . More ways to reach us:{" "}
          <Link href="/contact" className="text-accent underline-offset-2 hover:underline">
            Contact
          </Link>
          .
        </p>
      </section>
    </LegalDoc>
  );
}
