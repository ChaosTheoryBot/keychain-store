import Image from "next/image";

const examples = [
  {
    title: "Company logo → keychain",
    detail:
      "Uploaded mark restyled flat and bold, then auto-converted with max 4 colors.",
    src: "/examples/company-logo-keychain.jpg",
    alt: "Navy 3D-printed keychain with a flat NORTHLINE mountain logo in white, blue, and yellow, and a metal split ring.",
  },
  {
    title: "Prompted subject → charm",
    detail:
      "Describe any mascot, pet, or icon — we generate a clean silhouette, not a fixed default shape.",
    src: "/examples/prompted-subject-charm.jpg",
    alt: "Sitting fox 3D-printed charm keychain with a metal split ring, shaped to the fox outline rather than a square plate.",
  },
  {
    title: "Same design, any quantity",
    detail:
      "Order identical keychains in one cart line — or add more designs as separate lines.",
    src: "/examples/same-design-quantity.jpg",
    alt: "Eight identical navy fox keychains arranged in two rows, showing one design ordered in quantity.",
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
          Example pictures of a logo keychain, a prompted mascot charm, and the
          same design ordered in quantity.
        </p>
        <ul className="mt-10 grid gap-6 sm:grid-cols-3">
          {examples.map((ex) => (
            <li
              key={ex.title}
              className="rounded-2xl border border-border bg-background-elevated p-6"
            >
              <div className="relative mb-5 aspect-[3/2] overflow-hidden rounded-xl">
                <Image
                  src={ex.src}
                  alt={ex.alt}
                  fill
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 360px"
                  className="object-cover"
                />
              </div>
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
