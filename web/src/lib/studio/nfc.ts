import { validateNfcUrl } from "@/lib/checkout/configuration";

export type StudioNfcSelection = {
  enabled: boolean;
  targetUrl: string | null;
};

export type StudioNfcIssue = {
  code: string;
  message: string;
};

export function parseStudioNfcEnabled(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  const raw = String(value ?? "")
    .trim()
    .toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

/**
 * Customers may type a bare domain. Store the https address checkout already
 * requires, and leave other schemes alone so validation can reject them.
 */
export function normalizeStudioNfcUrl(raw: string | null | undefined): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (/^http:\/\//i.test(trimmed)) {
    return `https://${trimmed.slice("http://".length)}`;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  if (/\s/.test(trimmed) || !trimmed.includes(".")) return trimmed;
  return `https://${trimmed}`;
}

export function studioNfcLinkIssue(
  enabled: boolean,
  url: string | null | undefined,
): StudioNfcIssue | null {
  if (!enabled) return null;
  const normalized = normalizeStudioNfcUrl(url);
  if (!normalized) {
    return {
      code: "nfc_url_required",
      message: "Add a link for where the NFC tag should go.",
    };
  }
  const issue = validateNfcUrl(normalized);
  if (issue) {
    return {
      code: issue.code === "nfc_url_required" ? issue.code : "nfc_url_invalid",
      message: "Enter a web address for the NFC tag, like https://example.com.",
    };
  }
  return null;
}

export function resolveStudioNfc(
  enabled: boolean,
  url: string | null | undefined,
): StudioNfcSelection {
  if (!enabled) return { enabled: false, targetUrl: null };
  return { enabled: true, targetUrl: normalizeStudioNfcUrl(url) || null };
}

export function readStudioNfcInput(source: Record<string, unknown> | null): {
  specified: boolean;
  enabled: boolean;
  url: string;
} {
  if (!source) return { specified: false, enabled: false, url: "" };
  if (source.nfc && typeof source.nfc === "object") {
    const nfc = source.nfc as Record<string, unknown>;
    return {
      specified: true,
      enabled: parseStudioNfcEnabled(nfc.enabled),
      url: typeof nfc.targetUrl === "string" ? nfc.targetUrl : "",
    };
  }
  if ("nfcEnabled" in source || "nfcUrl" in source) {
    return {
      specified: true,
      enabled: parseStudioNfcEnabled(source.nfcEnabled),
      url: typeof source.nfcUrl === "string" ? source.nfcUrl : "",
    };
  }
  return { specified: false, enabled: false, url: "" };
}

export function nfcFromDesignConfiguration(
  configuration: unknown,
): StudioNfcSelection {
  if (!configuration || typeof configuration !== "object") {
    return { enabled: false, targetUrl: null };
  }
  const cfg = configuration as Record<string, unknown>;
  const fromRoot = readStudioNfcInput(cfg);
  if (fromRoot.specified) {
    return resolveStudioNfc(fromRoot.enabled, fromRoot.url);
  }
  if (cfg.customerSettings && typeof cfg.customerSettings === "object") {
    const settings = cfg.customerSettings as Record<string, unknown>;
    const fromSettings = readStudioNfcInput({
      nfcEnabled: settings.nfcEnabled,
      nfcUrl: settings.nfcUrl,
      nfc: settings.nfc,
    });
    if (fromSettings.specified) {
      return resolveStudioNfc(fromSettings.enabled, fromSettings.url);
    }
  }
  return { enabled: false, targetUrl: null };
}
