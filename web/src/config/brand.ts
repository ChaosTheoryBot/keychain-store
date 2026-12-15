/**
 * Central brand configuration — name, domain, palette, and logo paths live here.
 * Do not hardcode brand strings or colors elsewhere in the UI.
 */

export const brand = {
  name: "Custom Keyworks",
  /** Logo lockup tagline */
  tagline: "Designed by you. Made by us.",
  /** Locked production domain (DNS / Cloudflare when deploying). */
  domain: "customkeyworks.com",
  logo: {
    /**
     * Sky-blue + white lockup (2026-12-14). Designed for dark UI;
     * used site-wide (header compact omits tiny tagline).
     */
    full: "/brand/custom-keyworks-logo.png",
    header: "/brand/custom-keyworks-logo-header-v2.png",
    /** Aliases — same sky lockup (dark-theme primary). */
    fullOnDark: "/brand/custom-keyworks-logo.png",
    headerOnDark: "/brand/custom-keyworks-logo-header-v2.png",
    alt: "Custom Keyworks — Designed by you. Made by us.",
  },
  /**
   * Official palette (dark theme + sky accent).
   * CSS variables in globals.css mirror these values.
   */
  colors: {
    primarySky: "#38BDF8",
    softSky: "#7DD3FC",
    warmWhite: "#F4F4F5",
    charcoal: "#F4F4F5",
    lightBorder: "#2A3340",
    background: "#0C1017",
    backgroundElevated: "#151B24",
  },
  accent: "#38BDF8",
  accentHover: "#0EA5E9",
  accentForeground: "#0B1220",
  accentMuted: "#0C4A6E",
  supportEmail: "hello@customkeyworks.com",
  /** Public product claims — advertise only options we actually support. */
  supported: {
    maxFilamentColors: 4,
    nozzlesMm: [0.2, 0.4] as const,
    inputModes: [
      "Company logo upload (any brand mark)",
      "AI text prompt (any subject you describe)",
      "Photo / illustration upload",
      "Name text on the keychain",
    ] as const,
    styles: [
      "Clean logo",
      "Bold outline",
      "Flat vector",
      "Minimal line",
      "Silhouette",
      "Emblem",
    ] as const,
    nfcUpgrade: true,
    bulkOrdering: true,
  },
  pricing: {
    /**
     * Display starting price ($14.99). Authoritative amounts live in DB
     * `pricing_tiers.unit_price_cents` (seeded 1499 for Single).
     */
    startingFromUsd: 14.99,
    startingFromCents: 1499,
    currency: "USD",
  },
} as const;

export type Brand = typeof brand;

export function isSupportedInputMode(
  mode: string,
): mode is (typeof brand.supported.inputModes)[number] {
  return (brand.supported.inputModes as readonly string[]).includes(mode);
}
