import { brand } from "@/config/brand";

const faqs = [
  {
    q: "Do I need design or 3D experience?",
    a: "No. Create a flat 2D design with AI or upload a plain logo. We manufacture the keychain from that image.",
  },
  {
    q: "What does it cost?",
    a: "Tiers apply to identical designs only: 1 $14.99 · 2–4 $9.99 · 5–9 $7.99 · 10–19 $5.99 · 20–49 $4.99 · 50–99 $4.49 · 100–249 $3.99 · 250+ custom quote. NFC is +$2.00 per keychain and is not bulk-discounted. Different names, lettering, colors, logos, sizes, or shapes are separate designs.",
  },
  {
    q: "Can each keychain have a different name?",
    a: "No. Every keychain in a cart line is identical (one design, quantity, and NFC link). Add another line for a different design.",
  },
  {
    q: "Will my photo look photorealistic in plastic?",
    a: "No. We use clean, print-friendly flat artwork. Professional style chips keep AI output manufacturable.",
  },
  {
    q: "When do you start making my keychain?",
    a: "After payment is verified. Each design is converted manually for production — never unattended.",
  },
  {
    q: "What about shipping?",
    a: "Orders ship after QC. Tracking appears on your order once a label is created. Shipping is priced separately.",
  },
  {
    q: "Can I return or exchange a keychain?",
    a: `No. Every keychain is custom made to order, so all sales are final and items are non-returnable. Please review your design preview and NFC URL before paying. If something arrives damaged in transit or does not match the order we fulfilled, email ${brand.supportEmail} — contacting us does not promise a refund. See Returns & Refunds for details.`,
  },
] as const;

export function Faq() {
  return (
    <section id="faq" className="scroll-mt-20 bg-background-elevated py-20">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <h2 className="font-display text-3xl font-semibold tracking-tight text-charcoal">
          FAQ
        </h2>
        <dl className="mt-10 space-y-8">
          {faqs.map((item) => (
            <div key={item.q}>
              <dt className="font-display text-lg font-semibold text-charcoal">
                {item.q}
              </dt>
              <dd className="mt-2 text-muted">{item.a}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
