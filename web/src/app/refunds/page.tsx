import type { Metadata } from "next";
import Link from "next/link";
import {
  LegalDoc,
  LegalDraftBanner,
} from "@/components/legal/legal-doc";
import { brand } from "@/config/brand";

export const metadata: Metadata = {
  title: "Returns & Refunds — All Sales Final",
  description:
    "Custom Keyworks products are made to order. All sales are final; items are non-returnable.",
};

export default function RefundsPage() {
  return (
    <LegalDoc
      title="Returns & Refunds"
      updated="December 14, 2026"
      banner={
        <LegalDraftBanner>
          <strong>Draft — needs legal review.</strong> This policy reflects our
          made-to-order, all-sales-final practice. Have counsel review before
          treating it as final for launch.
        </LegalDraftBanner>
      }
    >
      <section>
        <h2>All sales are final</h2>
        <p>
          Every {brand.name} keychain is a custom product, made to order from
          artwork and options you approve. Because each item is produced for a
          specific order,{" "}
          <strong className="text-charcoal">
            there are no returns or refunds, and all sales are final
          </strong>
          . We do not accept returns, exchanges, or refunds for change of mind,
          preference after approval, or designs you later decide you dislike.
        </p>
      </section>
      <section>
        <h2>Made to order and non-returnable</h2>
        <p>
          Items are manufactured after payment is confirmed. Custom-made goods
          are non-returnable. Please review your design preview, quantity,
          shipping address, and any NFC destination URL carefully before you pay.
        </p>
      </section>
      <section>
        <h2>Order accuracy is your responsibility</h2>
        <p>
          You are responsible for confirming that your order is correct before
          checkout, including:
        </p>
        <ul>
          <li>Design artwork and preview</li>
          <li>Quantity and product options</li>
          <li>NFC URL (when enabled) — must be the https:// link you intend</li>
          <li>Shipping name and address</li>
        </ul>
        <p>
          We produce what you approved and paid for. We are not responsible for
          mistakes in customer-supplied design choices, NFC links, or addresses.
        </p>
      </section>
      <section>
        <h2>Contact us about order issues</h2>
        <p>
          If something goes wrong on our side — for example, an item arrives
          damaged in transit, or the shipment does not match the order you paid
          for — email us. Contacting us does not create a right to a refund,
          remake, or exchange; we will review the facts and respond.
        </p>
        <p>
          Email{" "}
          <a
            href={`mailto:${brand.supportEmail}`}
            className="text-accent underline-offset-2 hover:underline"
          >
            {brand.supportEmail}
          </a>{" "}
          with your order ID, a short description, and photos when relevant.
          See also our{" "}
          <Link
            href="/contact"
            className="text-accent underline-offset-2 hover:underline"
          >
            Contact
          </Link>{" "}
          page.
        </p>
      </section>
      <section>
        <h2>Related policies</h2>
        <p>
          See also our{" "}
          <Link
            href="/shipping"
            className="text-accent underline-offset-2 hover:underline"
          >
            Shipping Policy
          </Link>{" "}
          and{" "}
          <Link
            href="/terms"
            className="text-accent underline-offset-2 hover:underline"
          >
            Terms of Service
          </Link>
          .
        </p>
      </section>
    </LegalDoc>
  );
}
