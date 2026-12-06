/**
 * Featured examples use abstract placeholders only — no fabricated product photos.
 */
const examples = [
  {
    title: "Pet portrait → cartoon",
    detail: "Photo simplified to bold shapes, 3–4 mapped filament colors.",
  },
  {
    title: "Logo → raised mark",
    detail: "Clean edges, limited palette, printable line thickness.",
  },
  {
    title: "Text-only charm",
    detail: "Custom lettering with supported fonts and hole placement.",
  },
] as const;

export function Examples() {
  return (
    <section id="examples" className="py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <h2 className="font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Customization examples
        </h2>
        <p className="mt-3 max-w-2xl text-muted">
          Genuine finished-product photography will appear here once available.
          Until then, these describe supported workflows — not stock mockups of
          printed pieces.
        </p>
        <ul className="mt-10 grid gap-6 sm:grid-cols-3">
          {examples.map((ex) => (
            <li
              key={ex.title}
              className="rounded-2xl border border-border bg-background-elevated p-6"
            >
              <div
                className="mb-5 aspect-[4/3] rounded-xl bg-gradient-to-br from-warm-wash to-accent-muted"
                aria-hidden
              />
              <h3 className="font-display text-lg font-semibold text-charcoal">
                {ex.title}
              </h3>
              <p className="mt-2 text-sm text-muted">{ex.detail}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
