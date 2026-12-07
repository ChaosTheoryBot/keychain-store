import type { Metadata } from "next";
import { brand } from "@/config/brand";

export const metadata: Metadata = {
  title: "Privacy Policy",
};

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        <strong>Draft — needs legal review.</strong> This is a placeholder
        privacy policy for product development. Do not treat it as legal advice
        or as a final policy for production launch.
      </p>
      <h1 className="mt-8 font-display text-3xl font-semibold text-charcoal">
        Privacy Policy
      </h1>
      <p className="mt-2 text-sm text-soft-gray">Last updated: December 6, 2026</p>

      <div className="prose-like mt-8 space-y-6 text-muted">
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Who we are
          </h2>
          <p>
            {brand.name} (&quot;we&quot;) operates a custom 3D-printed keychain
            storefront. Contact: {brand.supportEmail}.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Data we collect
          </h2>
          <p>
            Account email and authentication data; designs, uploads, and AI
            prompts you submit; order and shipping details; payment metadata from
            our processor (we do not store card numbers); and basic technical
            logs needed to run the service.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            How we use data
          </h2>
          <p>
            To create your account, generate manufacturable artwork, fulfill
            orders, provide support, prevent abuse, and improve the product.
            Customer photos and designs are private by default and are not made
            public without your action.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Sharing
          </h2>
          <p>
            We use processors such as hosting, database/auth, payment, and email
            providers as needed to operate the service. We do not sell personal
            information.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Retention & deletion
          </h2>
          <p>
            You may request account and data deletion. We retain records required
            for legal, tax, or fraud-prevention purposes as applicable.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Contact
          </h2>
          <p>
            Privacy questions: {brand.supportEmail}.
          </p>
        </section>
      </div>
    </article>
  );
}
