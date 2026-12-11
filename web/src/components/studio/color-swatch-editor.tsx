"use client";

import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";

export type SwatchColor = {
  hex: string;
  filamentId?: string | null;
  filamentName?: string | null;
};

export type FilamentOption = {
  id: string;
  color_name: string;
  color_hex: string;
};

type Props = {
  colors: SwatchColor[];
  filaments: FilamentOption[];
  onChange: (next: SwatchColor[]) => void;
  /** Hard AMS total — includes base/border/artwork/text. */
  maxColors?: number;
};

/**
 * Live AMS palette editor. Customers remap reduced artwork slots to stocked
 * filaments. Total slots never exceed AMS_MAX_FILAMENT_COLORS (4).
 */
export function ColorSwatchEditor({
  colors,
  filaments,
  onChange,
  maxColors = AMS_MAX_FILAMENT_COLORS,
}: Props) {
  const hardMax = Math.min(AMS_MAX_FILAMENT_COLORS, maxColors);
  const slots = colors.slice(0, hardMax);

  function setSlot(index: number, filamentId: string) {
    const filament = filaments.find((f) => f.id === filamentId);
    if (!filament) return;
    // Distinct filaments only — AMS slots must not repeat the same spool.
    const taken = new Set(
      slots
        .map((c, i) => (i === index ? null : c.filamentId))
        .filter(Boolean),
    );
    if (taken.has(filament.id)) return;
    const next = slots.map((c, i) =>
      i === index
        ? {
            hex: filament.color_hex,
            filamentId: filament.id,
            filamentName: filament.color_name,
          }
        : c,
    );
    onChange(next);
  }

  function removeSlot(index: number) {
    if (slots.length <= 1) return;
    onChange(slots.filter((_, i) => i !== index));
  }

  function addSlot() {
    if (slots.length >= hardMax) return;
    const used = new Set(slots.map((c) => c.filamentId).filter(Boolean));
    const nextFilament =
      filaments.find((f) => !used.has(f.id)) ?? filaments[0];
    if (!nextFilament) return;
    onChange([
      ...slots,
      {
        hex: nextFilament.color_hex,
        filamentId: nextFilament.id,
        filamentName: nextFilament.color_name,
      },
    ]);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium text-charcoal">
          Filament colors ({slots.length}/{hardMax})
        </p>
        <p className="text-[11px] text-soft-gray">
          AMS hard limit — total includes base, border, artwork, and text
        </p>
      </div>
      <ul className="space-y-2">
        {slots.map((c, i) => (
          <li
            key={`${c.hex}-${i}`}
            className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background-elevated px-3 py-2"
          >
            <span
              className="h-7 w-7 shrink-0 rounded-full border border-black/10"
              style={{ background: c.hex }}
              aria-hidden
            />
            <label className="flex min-w-0 flex-1 flex-col text-xs text-muted">
              <span className="font-medium text-charcoal">
                {i === 0 ? "Base / body" : `Color ${i + 1}`}
              </span>
              <select
                value={c.filamentId ?? ""}
                onChange={(e) => setSlot(i, e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-charcoal"
              >
                <option value="" disabled>
                  Choose filament
                </option>
                {filaments.map((f) => {
                  const usedElsewhere = slots.some(
                    (s, j) => j !== i && s.filamentId === f.id,
                  );
                  return (
                    <option key={f.id} value={f.id} disabled={usedElsewhere}>
                      {f.color_name}
                    </option>
                  );
                })}
              </select>
            </label>
            {slots.length > 1 ? (
              <button
                type="button"
                onClick={() => removeSlot(i)}
                className="text-xs font-semibold text-muted hover:text-charcoal"
              >
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {slots.length < hardMax ? (
        <button
          type="button"
          onClick={addSlot}
          className="text-xs font-semibold text-accent"
        >
          Add color ({hardMax - slots.length} left)
        </button>
      ) : (
        <p className="text-[11px] text-soft-gray">
          All {hardMax} AMS slots in use.
        </p>
      )}
    </div>
  );
}
