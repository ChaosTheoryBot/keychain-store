"use client";

const PRESETS = [1, 2, 5, 10, 20, 50, 100] as const;

type Props = {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  id?: string;
};

export function QuantityChooser({
  value,
  onChange,
  min = 1,
  max = 500,
  id = "quantity",
}: Props) {
  function set(next: number) {
    const n = Math.min(max, Math.max(min, Math.round(next) || min));
    onChange(n);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Decrease quantity"
          onClick={() => set(value - 1)}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-background-elevated text-xl font-semibold text-charcoal transition hover:bg-warm-wash"
        >
          −
        </button>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={value}
          onChange={(e) => set(Number(e.target.value) || min)}
          className="h-12 w-full min-w-0 rounded-xl border border-border bg-background-elevated px-3 text-center text-lg font-semibold text-charcoal outline-none ring-accent focus:ring-2"
        />
        <button
          type="button"
          aria-label="Increase quantity"
          onClick={() => set(value + 1)}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-background-elevated text-xl font-semibold text-charcoal transition hover:bg-warm-wash"
        >
          +
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => set(p)}
            className={`min-h-10 min-w-12 rounded-full px-3 py-2 text-sm font-semibold transition ${
              value === p
                ? "bg-accent text-accent-foreground"
                : "border border-border bg-background-elevated text-charcoal"
            }`}
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
