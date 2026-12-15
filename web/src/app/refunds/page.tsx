import type { Metadata } from "next";
import Link from "next/link";
import {
  LegalDoc,
  LegalDraftBanner,
} from "@/components/legal/legal-doc";
import { brand } from "@/config/brand";

export const metadata: Metadata = {
  title: "Refund & Returns Policy",
};

export default function RefundsPage() {
  return (
    <LegalDoc
      title="Refund & Returns Policy"
      updated="December 14, 2026"
      banner={
        <LegalDraftBanner>
          <strong>Draft — needs legal review.</strong> Made-to-order products
          have limited return options. Confirm these rules with counsel before
          launch.
        </LegalDraftBanner>
      }
    >
      <section>
        <h2>Made-to-order products</h2>
        <p>
          Every {brand.name} keychain is custom-made from artwork you approve.
          Because items are produced for a specific order, we generally do not
          accept returns for change-of-mind, wrong size preference after
          approval, or designs you later decide you dislike.
        </p>
      </section>
      <section>
        <h2>When we will make it right</h2>
        <p>Contact us if:</p>
        <ul>
          <li>Your order arrives damaged in transit</li>
          <li>You receive the wrong item relative to your paid order</li>
          <li>
            There is a clear manufacturing defect (for example, broken parts out
            of the package, severe print failure)
          </li>
        </ul>
        <p>
          Email{" "}
          <a
            href={`mailto:${brand.supportEmail}`}
            className="text-accent underline-offset-2 hover:underline"
          >
            {brand.supportEmail}
          </a>{" "}
          within 14 days of delivery with your order ID, photos of the issue,
          and a short description. We may offer a remake, partial refund, or
          full refund at our discretion based on the facts.
        </p>
      </section>
      <section>
        <h2>Cancellations</h2>
        <p>
          If you cancel before we start production, we will refund the paid
          amount (minus any non-recoverable processor fees when applicable).
          Once production has started, cancellations may not be available.
        </p>
      </section>
      <section>
        <h2>How refunds are issued</h2>
        <p>
          Approved refunds are returned to the original payment method through
          Stripe. Timing depends on your bank or card issuer.
        </p>
      </section>
      <section>
        <h2>Related policies</h2>
        <p>
          See also our{" "}
          <Link href="/shipping" className="text-accent underline-offset-2 hover:underline">
            Shipping Policy
          </Link>{" "}
          and{" "}
          <Link href="/terms" className="text-accent underline-offset-2 hover:underline">
            Terms of Service
          </Link>
          .
        </p>
      </section>
    </LegalDoc>
  );
}
