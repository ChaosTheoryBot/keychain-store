import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

/**
 * Playwright E2E — desktop + mobile layouts.
 * Stripe and OpenAI are mocked in test code (route handlers / fixtures), never in app production paths.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `npx next dev --hostname 127.0.0.1 --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      ...process.env,
      NEXT_PUBLIC_SITE_URL: baseURL,
      // No owner credentials: exercise DEV_ONLY studio path only.
      ALLOW_DEV_ONLY_MOCKS: "true",
      NODE_ENV: "development",
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      OPENAI_API_KEY: "",
      // Placeholder test-shaped keys so the configure UI enables Checkout;
      // Playwright route mocks intercept /api/checkout/session (no real Stripe calls).
      STRIPE_SECRET_KEY: "sk_test_placeholder_e2e_not_real",
      STRIPE_WEBHOOK_SECRET: "",
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_placeholder_e2e_not_real",
    },
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile",
      // Mobile layout via Chromium + iPhone viewport (no WebKit binary required).
      use: {
        browserName: "chromium",
        ...devices["iPhone 13"],
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
