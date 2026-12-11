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
    /** Charcoal + teal lockup for light backgrounds */
    full: "/brand/custom-keyworks-logo.png",
    header: "/brand/custom-keyworks-logo-header.png",
    /** Warm-white + teal lockup for dark backgrounds */
    fullOnDark: "/brand/custom-keyworks-logo-white.png",
    headerOnDark: "/brand/custom-keyworks-logo-white-header.png",
    alt: "Custom Keyworks — Designed by you. Made by us.",
  },
  /**
   * Official palette (owner-provided).
   * CSS variables in globals.css mirror these values.
   */
  colors: {
    primaryTeal: "#087F78",
    softMint: "#C9F7EE",
    warmWhite: "#FAF9F6",
    charcoal: "#242424",
    lightBorder: "#E5E4E0",
  },
  /** Convenience aliases used by components / tests */
  accent: "#087F78",
  accentHover: "#066861",
  accentMuted: "#C9F7EE",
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
