"use client";

import { useCallback, useEffect, useState } from "react";

type AdminDesign = {
  id: string;
  email: string | null;
  title: string | null;
  prompt: string | null;
  status: string;
  previewUrl: string | null;
  onOrder: boolean;
  updatedAt: string;
};

export function DesignsAdmin() {
  const [designs, setDesigns] = useState<AdminDesign[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setError(null);
    const res = await fetch("/api/admin/designs");
    const json = await res.json();
    if (!res.ok) {
      setError(json.error ?? "Could not load designs");
      setLoading(false);
      return;
    }
    setDesigns((json.designs as AdminDesign[] | undefined) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function deleteDesign(design: AdminDesign) {
    const name = design.title ?? design.prompt ?? "this design";
    const extra = design.onOrder
      ? " An existing order still needs the artwork, so that order copy stays."
      : "";
    const ok = window.confirm(`Delete ${name}? This cannot be undone.${extra}`);
    if (!ok) return;
    setBusyId(design.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/designs/${design.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Delete failed");
        return;
      }
      setDesigns((current) => current.filter((row) => row.id !== design.id));
    } catch {
      setError("Network error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold text-charcoal">
          Saved designs
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Delete old customer designs from the library. Artwork stays available
          when an existing order still needs it.
        </p>
      </div>

      {error ? (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : designs.length === 0 ? (
        <p className="rounded-lg border border-border bg-background-elevated p-5 text-sm text-muted">
          No saved designs.
        </p>
      ) : (
        <ul className="space-y-3">
          {designs.map((design) => (
            <li
              key={design.id}
              className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-background-elevated p-4"
            >
              <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-warm-wash">
                {design.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={design.previewUrl}
                    alt=""
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-muted">No preview</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-charcoal">
                  {design.title ?? design.prompt ?? "Untitled"}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {design.email ?? "Unknown customer"} · {design.status}
                  {design.onOrder ? " · used by an order" : ""} · updated{" "}
                  {new Date(design.updatedAt).toLocaleDateString()}
                </p>
              </div>
              <button
                type="button"
                disabled={busyId === design.id}
                onClick={() => void deleteDesign(design)}
                className="rounded-md border border-border bg-background px-3 py-2 text-sm font-medium text-charcoal transition hover:border-accent hover:text-accent disabled:opacity-50"
              >
                {busyId === design.id ? "Deleting…" : "Delete"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
