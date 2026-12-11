import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Prefer stable SSR/auth for Cloudflare OpenNext in Phase 1.
  // Cache Components can be re-enabled after verifying OpenNext compatibility.
  cacheComponents: false,
  // Cursor Apps / reverse proxies: browser Origin is the public app host
  // (e.g. custom-keyworks.apps.grok.bot) while Host/X-Forwarded-Host may be
  // the provider address. Without this, Server Actions (Sign up, Sign in)
  // abort with "Invalid Server Actions request" → generic server error page.
  experimental: {
    serverActions: {
      allowedOrigins: [
        "custom-keyworks.apps.grok.bot",
        "*.apps.grok.bot",
      ],
    },
    // Private Cursor Apps gate returns HTML (not CSS) for unauthenticated
    // `/_next/static/*.css` fetches. Even signed-in document requests can look
    // fully unstyled when stylesheet subrequests don't carry the gate cookie.
    // Inlining Tailwind into the HTML removes that extra CSS round-trip.
    inlineCss: true,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
