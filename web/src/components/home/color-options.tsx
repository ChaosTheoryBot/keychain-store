import { brand } from "@/config/brand";

const palette = [
  { name: "Matte White", hex: "#F5F5F0" },
  { name: "Matte Black", hex: "#1A1A1A" },
  { name: "Matte Red", hex: "#B91C1C" },
  { name: "Matte Blue", hex: "#1D4ED8" },
  { name: "Matte Green", hex: "#15803D" },
  { name: "Matte Yellow", hex: "#CA8A04" },
] as const;

export function ColorOptions() {
  return (
    <section id="colors" className="bg-warm-wash py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <h2 className="font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Real filament colors
        </h2>
        <p className="mt-3 max-w-2xl text-muted">
          Printed on a Bambu Lab P1S with AMS — up to{" "}
          {brand.supported.maxFilamentColors} distinct colors per keychain.
          Palette maps to in-stock Overture Matte PLA (inventory managed in the
          database).
        </p>
        <ul className="mt-10 flex flex-wrap gap-4">
          {palette.map((swatch) => (
            <li key={swatch.name} className="flex items-center gap-3">
              <span
                className="h-10 w-10 rounded-full border border-border shadow-sm"
                style={{ backgroundColor: swatch.hex }}
                aria-hidden
              />
              <span className="text-sm text-charcoal">{swatch.name}</span>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-soft-gray">
          Supported nozzles: {brand.supported.nozzlesMm.join(" mm, ")} mm.
          Availability can change with stock.
        </p>
      </div>
    </section>
  );
}
