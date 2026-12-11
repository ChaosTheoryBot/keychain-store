const faqs = [
  {
    q: "Do I need 3D printing experience?",
    a: "No. Upload your company logo or describe what you want; we handle restyling, simplification, geometry, and manufacturing.",
  },
  {
    q: "How many colors can I use?",
    a: "Up to four filament colors per keychain by default (Bambu AMS), mapped to real inventory.",
  },
  {
    q: "Will my photo look photorealistic in plastic?",
    a: "No. We convert photos into manufacturable illustration styles (cartoon, minimal, silhouette, and more).",
  },
  {
    q: "When do you start printing?",
    a: "After payment is verified and the owner approves the production files. Printing is never unattended or automatic.",
  },
  {
    q: "What about shipping?",
    a: "Orders ship after QC. Tracking will be available from your account once a label is created. Shipping is priced separately at checkout.",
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
