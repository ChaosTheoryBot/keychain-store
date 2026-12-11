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
