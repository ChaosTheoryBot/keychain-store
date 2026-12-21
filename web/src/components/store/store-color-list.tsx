type ColorSwatch = {
  id?: string;
  name: string;
  hex: string;
};

export function StoreColorList({
  colors,
  heading = "Store colors",
}: {
  colors: readonly ColorSwatch[];
  heading?: string;
}) {
  if (colors.length === 0) return null;
  return (
    <section data-testid="store-color-list">
      <h2 className="text-sm font-medium text-charcoal">{heading}</h2>
      <p className="mt-1 text-xs text-muted">
        Each keychain may use at most 4 of these colors.
      </p>
      <ul className="mt-3 flex flex-wrap gap-3">
        {colors.map((color) => (
          <li
            key={color.id ?? `${color.name}-${color.hex}`}
            className="flex items-center gap-2 text-sm text-charcoal"
          >
            <span
              className="h-6 w-6 rounded-full border border-border"
              style={{ backgroundColor: color.hex }}
              aria-hidden
            />
            {color.name}
          </li>
        ))}
      </ul>
    </section>
  );
}
