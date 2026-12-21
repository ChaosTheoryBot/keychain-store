"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export type FilamentRow = {
  id: string;
  brand: string;
  material: string;
  color_name: string;
  color_hex: string;
  stock_grams: number;
  estimated_cost_per_kg_cents: number | null;
  is_available: boolean;
};

export function FilamentsAdmin({ initial }: { initial: FilamentRow[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    id: "" as string,
    brand: "Overture",
    material: "Matte PLA",
    color_name: "",
    color_hex: "#F5F5F0",
    stock_grams: 1000,
    estimated_cost_per_kg_cents: 2200,
    is_available: true,
  });

  function edit(row: FilamentRow) {
    setForm({
      id: row.id,
      brand: row.brand,
      material: row.material,
      color_name: row.color_name,
      color_hex: row.color_hex,
      stock_grams: Number(row.stock_grams),
      estimated_cost_per_kg_cents: row.estimated_cost_per_kg_cents ?? 2200,
      is_available: row.is_available,
    });
  }

  function save() {
    setError(null);
    startTransition(async () => {
      const res = await fetch("/api/admin/filaments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: form.id || undefined,
          brand: form.brand,
          material: form.material,
          color_name: form.color_name,
          color_hex: form.color_hex,
          stock_grams: form.stock_grams,
          estimated_cost_per_kg_cents: form.estimated_cost_per_kg_cents,
          is_available: form.is_available,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Save failed");
        return;
      }
      setForm((f) => ({ ...f, id: "", color_name: "" }));
      router.refresh();
    });
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-xl font-semibold text-charcoal">
          Filament inventory
        </h2>
        <p className="mt-1 text-sm text-muted">
          Brand, material, color, stock, cost, availability. Match AMS slots
          before approving multicolor jobs. Filament is stocked for the 0.2 mm
          nozzle only.
        </p>
      </div>

      {error ? (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      <div className="grid gap-3 rounded-lg border border-border bg-background-elevated p-4 sm:grid-cols-2">
        {(
          [
            ["brand", "Brand"],
            ["material", "Material"],
            ["color_name", "Color name"],
            ["color_hex", "Hex"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="text-sm">
            <span className="text-muted">{label}</span>
            <input
              className="mt-1 w-full rounded-md border border-border px-3 py-2"
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          </label>
        ))}
        <label className="text-sm">
          <span className="text-muted">Stock (g)</span>
          <input
            type="number"
            className="mt-1 w-full rounded-md border border-border px-3 py-2"
            value={form.stock_grams}
            onChange={(e) =>
              setForm({ ...form, stock_grams: Number(e.target.value) })
            }
          />
        </label>
        <label className="text-sm">
          <span className="text-muted">Cost ¢ / kg</span>
          <input
            type="number"
            className="mt-1 w-full rounded-md border border-border px-3 py-2"
            value={form.estimated_cost_per_kg_cents}
            onChange={(e) =>
              setForm({
                ...form,
                estimated_cost_per_kg_cents: Number(e.target.value),
              })
            }
          />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input
            type="checkbox"
            checked={form.is_available}
            onChange={(e) =>
              setForm({ ...form, is_available: e.target.checked })
            }
          />
          Available
        </label>
        <button
          type="button"
          disabled={pending || !form.color_name}
          onClick={save}
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:bg-accent-hover disabled:opacity-50 sm:col-span-2"
        >
          {form.id ? "Update filament" : "Add filament"}
        </button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-background-elevated">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-border text-muted">
            <tr>
              <th className="px-4 py-3">Color</th>
              <th className="px-4 py-3">Brand</th>
              <th className="px-4 py-3">Stock</th>
              <th className="px-4 py-3">Available</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {initial.map((row) => (
              <tr key={row.id} className="border-b border-border/70">
                <td className="px-4 py-3">
                  <span
                    className="mr-2 inline-block h-3 w-3 rounded-sm border border-border"
                    style={{ background: row.color_hex }}
                  />
                  {row.color_name}
                </td>
                <td className="px-4 py-3">
                  {row.brand} · {row.material}
                </td>
                <td className="px-4 py-3">{row.stock_grams} g</td>
                <td className="px-4 py-3">
                  {row.is_available ? "Yes" : "No"}
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    className="text-accent hover:underline"
                    onClick={() => edit(row)}
                  >
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
