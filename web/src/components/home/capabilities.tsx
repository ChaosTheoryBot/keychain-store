import { brand } from "@/config/brand";

export function Capabilities() {
  return (
    <section id="capabilities" className="py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <h2 className="font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Designed for manufacturing
        </h2>
        <p className="mt-3 max-w-2xl text-muted">
          Any company logo or subject — uploaded or prompted — is restyled flat,
          quantized to our filament palette (≤4 colors), and converted to a
          printable silhouette. Never sent raw to the printer.
        </p>

        <div className="mt-12 grid gap-8 lg:grid-cols-2">
          <div>
            <h3 className="font-display text-lg font-semibold text-charcoal">
              Ways to create
            </h3>
            <ul className="mt-4 space-y-2 text-muted">
              {brand.supported.inputModes.map((mode) => (
                <li key={mode} className="flex gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                  {mode}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-display text-lg font-semibold text-charcoal">
              Illustration styles
            </h3>
            <ul className="mt-4 space-y-2 text-muted">
              {brand.supported.styles.map((style) => (
                <li key={style} className="flex gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                  {style}
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm text-soft-gray">
              Photorealistic prints are not supported — we optimize for bold,
              manufacturable shapes.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
