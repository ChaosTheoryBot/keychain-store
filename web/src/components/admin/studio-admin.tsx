"use client";

import { useCallback, useEffect, useState } from "react";
import { STORE_NOZZLE_MM } from "@/config/nozzle";

type StudioAdminState = {
  generationsPerDay: number;
  fromDatabase: boolean;
  envDefault: number;
  allowExtraFilamentColors: boolean;
  ownerExemptFromDailyLimit: boolean;
  myUsageToday: number;
  utcDay: string;
};

export function StudioAdmin() {
  const [state, setState] = useState<StudioAdminState | null>(null);
  const [limitInput, setLimitInput] = useState("10");
  const [allowExtra, setAllowExtra] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await fetch("/api/admin/studio");
    const json = await res.json();
    if (!res.ok) {
      setError(json.error ?? "Failed to load studio settings");
      return;
    }
    setState(json as StudioAdminState);
    setLimitInput(String(json.generationsPerDay));
    setAllowExtra(Boolean(json.allowExtraFilamentColors));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveLimit() {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/admin/studio", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          generationsPerDay: Number(limitInput),
          allowExtraFilamentColors: allowExtra,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Save failed");
        return;
      }
      setMessage(
        `Saved: daily limit ${json.generationsPerDay}; extra filaments ${
          json.allowExtraFilamentColors ? "on" : "off"
        }`,
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function resetUsage(self: boolean) {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const body = self
        ? { action: "reset_usage" as const }
        : {
            action: "reset_usage" as const,
            email: resetEmail.trim().toLowerCase(),
          };
      if (!self && !body.email) {
        setError("Enter a customer email to reset");
        return;
      }
      const res = await fetch("/api/admin/studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Reset failed");
        return;
      }
      setMessage(
        `Reset ${json.updated} generation row(s) for ${json.utcDay} (UTC).`,
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-xl font-semibold text-charcoal">
          Studio generation limits
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Customers and guests stay protected. Your owner account is exempt from
          the daily AI generation count and spend cap (enforced on the generate
          API). Guests still cannot generate without signing in.
        </p>
      </div>

      {error ? (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {message}
        </p>
      ) : null}

      {state ? (
        <section className="rounded-lg border border-border bg-background-elevated p-5">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted">Customer daily limit</dt>
              <dd className="font-medium text-charcoal">
                {state.generationsPerDay}
                {state.fromDatabase ? " (admin DB)" : " (env default)"}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Env default</dt>
              <dd className="font-medium text-charcoal">{state.envDefault}</dd>
            </div>
            <div>
              <dt className="text-muted">Your counted usage today (UTC {state.utcDay})</dt>
              <dd className="font-medium text-charcoal">{state.myUsageToday}</dd>
            </div>
            <div>
              <dt className="text-muted">Owner daily limit</dt>
              <dd className="font-medium text-charcoal">Exempt</dd>
            </div>
            <div>
              <dt className="text-muted">Nozzle</dt>
              <dd className="font-medium text-charcoal">
                {STORE_NOZZLE_MM} mm only
              </dd>
            </div>
          </dl>

          <div className="mt-6 flex flex-wrap items-end gap-3">
            <label className="block text-sm">
              <span className="text-muted">Generations per customer / UTC day</span>
              <input
                type="number"
                min={1}
                max={1000}
                value={limitInput}
                onChange={(e) => setLimitInput(e.target.value)}
                className="mt-1 block w-40 rounded-md border border-border bg-background px-3 py-2"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-charcoal">
              <input
                type="checkbox"
                checked={allowExtra}
                onChange={(e) => setAllowExtra(e.target.checked)}
                className="size-4 rounded border-border"
              />
              <span>
                Allow extra filament colors
                <span className="mt-0.5 block text-xs text-muted">
                  Keep every artwork colour + backing (5+) via AMS/manual swaps.
                  Off = CIELAB merge to fit default AMS 4.
                </span>
              </span>
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveLimit()}
              className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-60"
            >
              Save settings
            </button>
          </div>
        </section>
      ) : (
        <p className="text-sm text-muted">Loading…</p>
      )}

      <section className="rounded-lg border border-border bg-background-elevated p-5">
        <h3 className="font-display text-lg font-semibold text-charcoal">
          Reset usage counters
        </h3>
        <p className="mt-1 text-sm text-muted">
          Cancels today&apos;s counted rows in{" "}
          <code className="text-xs">ai_generations</code> (
          <code className="text-xs">pending</code> /{" "}
          <code className="text-xs">processing</code> /{" "}
          <code className="text-xs">succeeded</code>) so they no longer count
          toward the daily gate.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void resetUsage(true)}
            className="rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-charcoal hover:border-accent disabled:opacity-60"
          >
            Reset my usage today
          </button>
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="block text-sm">
            <span className="text-muted">Customer email</span>
            <input
              type="email"
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              placeholder="customer@example.com"
              className="mt-1 block w-72 rounded-md border border-border bg-background px-3 py-2"
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void resetUsage(false)}
            className="rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-charcoal hover:border-accent disabled:opacity-60"
          >
            Reset that user today
          </button>
        </div>
      </section>
    </div>
  );
}
