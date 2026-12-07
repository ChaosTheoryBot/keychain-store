import type { Metadata } from "next";
import { brand } from "@/config/brand";

export const metadata: Metadata = {
  title: "Terms of Service",
};

export default function TermsPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        <strong>Draft — needs legal review.</strong> These terms are a working
        draft for development. Have counsel review before accepting real
        customer orders.
      </p>
      <h1 className="mt-8 font-display text-3xl font-semibold text-charcoal">
        Terms of Service
      </h1>
      <p className="mt-2 text-sm text-soft-gray">Last updated: December 6, 2026</p>

      <div className="mt-8 space-y-6 text-muted">
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Agreement
          </h2>
          <p>
            By using {brand.name}, you agree to these terms. If you do not
            agree, do not use the service.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Custom products
          </h2>
          <p>
            Products are made to order from designs you approve. You confirm you
            have rights to upload photos, logos, and artwork you submit, and that
            content is not illegal or prohibited.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Manufacturing
          </h2>
          <p>
            We aim for durable, printable results but do not guarantee that every
            design is printable without changes. Models pass validation checks;
            the owner may reject or request regeneration. We never claim
            &quot;guaranteed printable.&quot;
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Payments & fulfillment
          </h2>
          <p>
            Prices are shown before checkout. Payment is processed by Stripe. We
            begin production after payment is verified server-side. Shipping
            timelines are estimates.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Limitation of liability
          </h2>
          <p>
            To the fullest extent permitted by law, {brand.name} is not liable
            for indirect or consequential damages arising from use of the
            service. Reminder: this clause must be reviewed by counsel.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl font-semibold text-charcoal">
            Contact
          </h2>
          <p>{brand.supportEmail}</p>
        </section>
      </div>
    </article>
  );
}
