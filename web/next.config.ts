import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Prefer stable SSR/auth for Cloudflare OpenNext in Phase 1.
  // Cache Components can be re-enabled after verifying OpenNext compatibility.
  cacheComponents: false,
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
