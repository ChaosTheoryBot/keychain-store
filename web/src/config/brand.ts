/**
 * Central brand configuration — change name, domain, and accent here only.
 * Do not hardcode brand strings or the accent color elsewhere in the UI.
 */

export const brand = {
  name: "Custom Keyworks",
  tagline: "Custom 3D-printed keychains",
  /** Locked production domain (DNS / Cloudflare when deploying). */
  domain: "customkeyworks.com",
  /**
   * Single distinctive accent (deep teal). Palette otherwise: white, warm off-white,
   * charcoal, soft gray — see globals.css CSS variables.
   */
  accent: "#0F766E",
  accentHover: "#0D9488",
  accentMuted: "#CCFBF1",
  supportEmail: "hello@customkeyworks.com",
  /** Public product claims — advertise only options we actually support. */
  supported: {
    maxFilamentColors: 4,
    nozzlesMm: [0.2, 0.4] as const,
    inputModes: [
      "AI text prompt",
      "Photo upload",
      "Logo / illustration upload",
      "Text-based designs",
    ] as const,
    styles: [
      "Cartoon",
      "Minimal",
      "Bold outline",
      "Flat illustration",
      "Silhouette",
    ] as const,
    nfcUpgrade: true,
    bulkOrdering: true,
  },
  pricing: {
    /** Display starting price; authoritative tiers live in DB `pricing_tiers`. */
    startingFromUsd: 15,
    currency: "USD",
  },
} as const;

export type Brand = typeof brand;

export function isSupportedInputMode(
  mode: string,
): mode is (typeof brand.supported.inputModes)[number] {
  return (brand.supported.inputModes as readonly string[]).includes(mode);
}
