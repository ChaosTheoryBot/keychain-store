import { afterEach, describe, expect, it } from "vitest";
import {
  getStripe,
  resetStripeClientForTests,
} from "@/lib/stripe/client";
import {
  assertStripeSafeForEnvironment,
  getStripeEnv,
  isStripeTestMode,
} from "@/lib/stripe/config";

const KEYS = [
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
] as const;

const saved: Record<string, string | undefined> = {};

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
    delete saved[k];
  }
  resetStripeClientForTests();
});

function setEnv(partial: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const k of KEYS) {
    if (!(k in saved)) saved[k] = process.env[k];
  }
  for (const [k, v] of Object.entries(partial)) {
    process.env[k] = v;
  }
}

describe("Stripe env / test-mode guards", () => {
  it("reports unset when keys missing (never invents credentials)", () => {
    setEnv({
      STRIPE_SECRET_KEY: "",
      STRIPE_PUBLISHABLE_KEY: "",
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "",
    });
    const env = getStripeEnv();
    expect(env.configured).toBe(false);
    expect(env.mode).toBe("unset");
    expect(assertStripeSafeForEnvironment().ok).toBe(false);
  });

  it("detects test mode keys with secret alone (hosted Checkout)", () => {
    setEnv({
      STRIPE_SECRET_KEY: "sk_test_placeholder_not_real",
      STRIPE_PUBLISHABLE_KEY: "",
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "",
    });
    expect(getStripeEnv().configured).toBe(true);
    expect(getStripeEnv().mode).toBe("test");
    expect(isStripeTestMode()).toBe(true);
    expect(assertStripeSafeForEnvironment().ok).toBe(true);
  });

  it("reads STRIPE_PUBLISHABLE_KEY App Secret alias", () => {
    setEnv({
      STRIPE_SECRET_KEY: "sk_test_placeholder_not_real",
      STRIPE_PUBLISHABLE_KEY: "pk_test_alias_not_real",
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "",
    });
    expect(getStripeEnv().publishableKey).toBe("pk_test_alias_not_real");
  });

  it("uses the fetch HTTP client so Cloudflare Workers can call Stripe", () => {
    setEnv({
      STRIPE_SECRET_KEY: "sk_test_placeholder_not_real",
    });
    const stripe = getStripe();
    expect(stripe).not.toBeNull();
    const httpClient = stripe!.getApiField("httpClient") as {
      getClientName: () => string;
    };
    expect(httpClient.getClientName()).toBe("fetch");
  });
});
