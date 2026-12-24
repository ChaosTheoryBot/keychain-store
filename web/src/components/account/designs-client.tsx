"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type DesignRow = {
  id: string;
  title: string | null;
  status: string;
  prompt: string | null;
  previewUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

export function DesignsClient({ designs }: { designs: DesignRow[] }) {
  const router = useRouter();
  const [rows, setRows] = useState(designs);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function deleteDesign(design: DesignRow) {
    const name = design.title ?? design.prompt ?? "this design";
    const ok = window.confirm(
      `Delete ${name}? This cannot be undone. If an order still needs this artwork, that order copy stays.`,
    );
    if (!ok) return;
    setBusyId(design.id);
    setError(null);
    try {
      const res = await fetch(`/api/studio/designs/${design.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Delete failed");
        return;
      }
      setRows((current) => current.filter((row) => row.id !== design.id));
      router.refresh();
    } catch {
      setError("Network error");
    } finally {
      setBusyId(null);
    }
  }

  if (rows.length === 0) {
    return (
      <p className="mt-8 rounded-2xl border border-border bg-background-elevated p-6 text-sm text-muted">
        No designs yet.{" "}
        <a href="/studio" className="font-semibold text-accent">
          Open Design Studio
        </a>{" "}
        to create one with AI or a plain logo upload.
      </p>
    );
  }

  return (
    <div className="mt-8 space-y-4">
      {error ? (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      <ul className="grid gap-4 sm:grid-cols-2">
        {rows.map((d) => (
          <li
            key={d.id}
            className="overflow-hidden rounded-2xl border border-border bg-background-elevated"
          >
            <div className="flex aspect-[4/3] items-center justify-center bg-warm-wash p-4">
              {d.previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={d.previewUrl}
                  alt={d.title ?? "Design"}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <span className="text-sm text-muted">No preview yet</span>
              )}
            </div>
            <div className="space-y-2 p-4">
              <p className="truncate font-medium text-charcoal">
                {d.title ?? d.prompt ?? "Untitled"}
              </p>
              <p className="text-xs text-muted">
                {d.status} · updated{" "}
                {new Date(d.updatedAt).toLocaleDateString()}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <a
                  href={`/configure?design=${encodeURIComponent(d.id)}`}
                  className="inline-flex min-h-11 items-center rounded-full bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground"
                >
                  Order
                </a>
                {d.previewUrl ? (
                  <a
                    href={d.previewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 items-center rounded-full border border-border px-4 py-2 text-xs font-semibold text-charcoal"
                  >
                    Download image
                  </a>
                ) : null}
                <button
                  type="button"
                  disabled={busyId === d.id}
                  onClick={() => void deleteDesign(d)}
                  className="inline-flex min-h-11 items-center rounded-full border border-border px-4 py-2 text-xs font-semibold text-charcoal disabled:opacity-50"
                >
                  {busyId === d.id ? "Deleting…" : "Delete"}
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
