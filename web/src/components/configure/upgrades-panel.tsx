"use client";

import { useMemo, useRef } from "react";
import {
  FONT_OPTIONS,
  FALLBACK_CONSTRAINTS,
} from "@/config/product";
import {
  NAME_MAX_LENGTH,
  NFC_CONTENT_TYPES,
  NFC_UPGRADE_LABEL,
  NFC_UPGRADE_SURCHARGE_CENTS,
  expandNamesForQuantity,
  nameSurchargePerUnitCents,
  parseNameCsv,
  parseNameListText,
  type NfcContentTypeId,
} from "@/config/upgrades";
import { formatUsd } from "@/lib/pricing/engine";
import { estimateNfcCavityFit } from "@/lib/nfc/cavity-fit";

export type NamePersonalizationState = {
  enabled: boolean;
  mode: "same" | "unique";
  sharedName: string;
  names: string[];
  font: string;
  textColorHex: string;
  nameplateBgHex: string;
};

export type NfcUpgradeState = {
  enabled: boolean;
  contentType: NfcContentTypeId;
  destinationMode: "same" | "individual";
  targetUrl: string;
  destinations: string[];
  mountType: "embedded" | "surface" | "recessed" | "none";
};

type Props = {
  quantity: number;
  namePersonalization: NamePersonalizationState;
  onNameChange: (next: NamePersonalizationState) => void;
  nfc: NfcUpgradeState;
  onNfcChange: (next: NfcUpgradeState) => void;
  inventoryHexes: string[];
  widthMm: number;
  heightMm: number;
  thicknessMm: number;
  shape: string;
};

export function UpgradesPanel({
  quantity,
  namePersonalization: np,
  onNameChange,
  nfc,
  onNfcChange,
  inventoryHexes,
  widthMm,
  heightMm,
  thicknessMm,
  shape,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const namePerUnit = nameSurchargePerUnitCents(quantity);
  const nfcFit = useMemo(
    () => estimateNfcCavityFit({ widthMm, heightMm, thicknessMm, shape }),
    [widthMm, heightMm, thicknessMm, shape],
  );
  const previewNames = useMemo(
    () =>
      np.enabled
        ? expandNamesForQuantity(quantity, np.mode, np.sharedName, np.names)
        : [],
    [np, quantity],
  );

  function syncNamesToQuantity(
    mode: "same" | "unique",
    sharedName: string,
    names: string[],
  ): string[] {
    if (mode === "same") return names;
    const next = names.slice(0, quantity);
    while (next.length < quantity) next.push("");
    return next;
  }

  function onBulkPaste(raw: string) {
    const parsed = parseNameListText(raw).slice(0, quantity);
    while (parsed.length < quantity) parsed.push("");
    onNameChange({
      ...np,
      mode: "unique",
      names: parsed,
      enabled: true,
    });
  }

  async function onCsvUpload(file: File) {
    const text = await file.text();
    const parsed = parseNameCsv(text).slice(0, quantity);
    while (parsed.length < quantity) parsed.push("");
    onNameChange({
      ...np,
      mode: "unique",
      names: parsed,
      enabled: true,
    });
  }

  return (
    <div className="mt-8 space-y-8">
      <section className="rounded-2xl border border-border bg-background-elevated p-4">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={np.enabled}
            onChange={(e) => {
              const enabled = e.target.checked;
              onNameChange({
                ...np,
                enabled,
                names: syncNamesToQuantity(np.mode, np.sharedName, np.names),
              });
            }}
            className="mt-1 size-4 accent-[var(--accent)]"
          />
          <span>
            <span className="block text-sm font-semibold text-charcoal">
              Individual name personalization
            </span>
            <span className="mt-0.5 block text-xs text-soft-gray">
              Nameplate text per keychain ·{" "}
              {formatUsd(namePerUnit)} each at qty {quantity} · programmatic
              (no AI)
            </span>
          </span>
        </label>

        {np.enabled ? (
          <div className="mt-4 space-y-4">
            <fieldset>
              <legend className="text-xs font-medium text-charcoal">
                Name mode
              </legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {(
                  [
                    ["same", "Same name for all"],
                    ["unique", "Unique per keychain"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() =>
                      onNameChange({
                        ...np,
                        mode: id,
                        names: syncNamesToQuantity(id, np.sharedName, np.names),
                      })
                    }
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                      np.mode === id
                        ? "bg-accent text-white"
                        : "border border-border text-charcoal"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>

            {np.mode === "same" ? (
              <label className="block text-sm text-charcoal">
                Name
                <input
                  value={np.sharedName}
                  maxLength={NAME_MAX_LENGTH}
                  onChange={(e) =>
                    onNameChange({ ...np, sharedName: e.target.value })
                  }
                  className="mt-2 w-full rounded-xl border border-border px-3 py-2 text-sm"
                  placeholder="Name on every keychain"
                />
              </label>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="rounded-full border border-border px-3 py-1.5 text-xs font-semibold"
                    onClick={() => {
                      const raw = window.prompt(
                        `Paste ${quantity} names (one per line or comma-separated)`,
                      );
                      if (raw != null) onBulkPaste(raw);
                    }}
                  >
                    Bulk paste list
                  </button>
                  <button
                    type="button"
                    className="rounded-full border border-border px-3 py-1.5 text-xs font-semibold"
                    onClick={() => fileRef.current?.click()}
                  >
                    Upload CSV
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".csv,text/csv,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void onCsvUpload(f);
                      e.target.value = "";
                    }}
                  />
                </div>
                <p className="text-xs text-soft-gray">
                  {np.names.filter((n) => n.trim()).length} / {quantity} names
                  filled
                </p>
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {Array.from({ length: quantity }, (_, i) => (
                    <label
                      key={i}
                      className="flex items-center gap-2 text-sm text-charcoal"
                    >
                      <span className="w-8 shrink-0 text-xs text-soft-gray">
                        #{i + 1}
                      </span>
                      <input
                        value={np.names[i] ?? ""}
                        maxLength={NAME_MAX_LENGTH}
                        onChange={(e) => {
                          const names = syncNamesToQuantity(
                            "unique",
                            np.sharedName,
                            np.names,
                          );
                          names[i] = e.target.value;
                          onNameChange({ ...np, names });
                        }}
                        className="w-full rounded-xl border border-border px-3 py-2 text-sm"
                        placeholder={`Name ${i + 1}`}
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-xs font-medium text-charcoal">
                Font
                <select
                  value={np.font}
                  onChange={(e) =>
                    onNameChange({ ...np, font: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-border bg-background px-2 py-2 text-sm"
                >
                  {FONT_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-charcoal">
                Text color
                <select
                  value={np.textColorHex}
                  onChange={(e) =>
                    onNameChange({ ...np, textColorHex: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-border bg-background px-2 py-2 text-sm"
                >
                  {inventoryHexes.map((hex) => (
                    <option key={hex} value={hex}>
                      {hex}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-charcoal">
                Nameplate background
                <select
                  value={np.nameplateBgHex}
                  onChange={(e) =>
                    onNameChange({ ...np, nameplateBgHex: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-border bg-background px-2 py-2 text-sm"
                >
                  {inventoryHexes.map((hex) => (
                    <option key={hex} value={hex}>
                      {hex}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {previewNames.length > 0 ? (
              <div>
                <p className="text-xs font-medium text-charcoal">
                  Per-item nameplate previews
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {previewNames.slice(0, Math.min(quantity, 12)).map((name, i) => (
                    <div
                      key={i}
                      className="flex h-14 items-center justify-center rounded-xl border border-border px-2 text-center text-xs font-semibold"
                      style={{
                        background: np.nameplateBgHex,
                        color: np.textColorHex,
                        fontFamily: np.font,
                      }}
                      title={`#${i + 1}`}
                    >
                      <span className="line-clamp-2">
                        {name || `Name ${i + 1}`}
                      </span>
                    </div>
                  ))}
                </div>
                {quantity > 12 ? (
                  <p className="mt-1 text-[11px] text-soft-gray">
                    Showing first 12 of {quantity}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="rounded-2xl border border-border bg-background-elevated p-4">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={nfc.enabled && nfcFit.ok}
            disabled={!nfcFit.ok}
            onChange={(e) =>
              onNfcChange({
                ...nfc,
                enabled: e.target.checked && nfcFit.ok,
                mountType: e.target.checked && nfcFit.ok ? "embedded" : "none",
                destinations:
                  e.target.checked && nfc.destinationMode === "individual"
                    ? syncDestinations(nfc.destinations, quantity)
                    : nfc.destinations,
              })
            }
            className="mt-1 size-4 accent-[var(--accent)]"
          />
          <span>
            <span className="block text-sm font-semibold text-charcoal">
              {NFC_UPGRADE_LABEL}
            </span>
            <span className="mt-0.5 block text-xs text-soft-gray">
              +{formatUsd(NFC_UPGRADE_SURCHARGE_CENTS)} per keychain · embedded
              tag cavity (manufacturing in follow-up PR)
            </span>
          </span>
        </label>

        {nfc.enabled ? (
          <div className="mt-4 space-y-4">
            <fieldset>
              <legend className="text-xs font-medium text-charcoal">
                Content
              </legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {NFC_CONTENT_TYPES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      onNfcChange({ ...nfc, contentType: t.id })
                    }
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                      nfc.contentType === t.id
                        ? "bg-accent text-white"
                        : "border border-border text-charcoal"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </fieldset>

            {nfc.contentType !== "blank" ? (
              <>
                <fieldset>
                  <legend className="text-xs font-medium text-charcoal">
                    Destination
                  </legend>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(
                      [
                        ["same", "Same for all"],
                        ["individual", "Individual per keychain"],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() =>
                          onNfcChange({
                            ...nfc,
                            destinationMode: id,
                            destinations:
                              id === "individual"
                                ? syncDestinations(nfc.destinations, quantity)
                                : nfc.destinations,
                          })
                        }
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                          nfc.destinationMode === id
                            ? "bg-accent text-white"
                            : "border border-border text-charcoal"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </fieldset>

                {nfc.destinationMode === "same" ? (
                  <label className="block text-sm text-charcoal">
                    HTTPS URL
                    <input
                      value={nfc.targetUrl}
                      onChange={(e) =>
                        onNfcChange({ ...nfc, targetUrl: e.target.value })
                      }
                      placeholder="https://example.com/your-link"
                      className="mt-2 w-full rounded-xl border border-border px-3 py-2 text-sm"
                    />
                  </label>
                ) : (
                  <div className="max-h-56 space-y-2 overflow-y-auto">
                    {Array.from({ length: quantity }, (_, i) => (
                      <label
                        key={i}
                        className="flex items-center gap-2 text-sm text-charcoal"
                      >
                        <span className="w-8 shrink-0 text-xs text-soft-gray">
                          #{i + 1}
                        </span>
                        <input
                          value={nfc.destinations[i] ?? ""}
                          onChange={(e) => {
                            const destinations = syncDestinations(
                              nfc.destinations,
                              quantity,
                            );
                            destinations[i] = e.target.value;
                            onNfcChange({ ...nfc, destinations });
                          }}
                          placeholder={`https://… (${i + 1})`}
                          className="w-full rounded-xl border border-border px-3 py-2 text-sm"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-soft-gray">
                Blank tags ship unprogrammed — you can write them later.
              </p>
            )}
            {!nfcFit.ok ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                NFC unavailable for this shape/size: {nfcFit.reason} Manufacturing
                will disable the cavity for unsafe configs.
              </p>
            ) : (
              <p className="text-[11px] text-soft-gray">
                Embedded cavity ~25.5×0.5 mm with a print pause for tag insert.
                Final fit is validated in manufacturing.
              </p>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function syncDestinations(destinations: string[], quantity: number): string[] {
  const next = destinations.slice(0, quantity);
  while (next.length < quantity) next.push("");
  return next;
}
