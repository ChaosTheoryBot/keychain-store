import { brand } from "@/config/brand";
import { FILAMENT_INVENTORY } from "@/config/filament-inventory";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";

export function ColorOptions() {
  return (
    <section id="colors" className="bg-warm-wash py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <h2 className="font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          Real colors
        </h2>
        <p className="mt-3 max-w-2xl text-muted">
          Printed on a Bambu Lab P1S — choose from{" "}
          {FILAMENT_INVENTORY.length} stocked colors, up to{" "}
          {AMS_MAX_FILAMENT_COLORS} distinct colors per keychain (base, border,
          artwork, and text combined). Max {AMS_MAX_FILAMENT_COLORS} colors.
        </p>
        <ul className="mt-10 flex flex-wrap gap-4">
          {FILAMENT_INVENTORY.map((swatch) => (
            <li key={swatch.id} className="flex items-center gap-3">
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
          Inventory list lives in one config — easy to extend when stock grows.
        </p>
      </div>
    </section>
  );
}
