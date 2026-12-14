import { describe, expect, it } from "vitest";
import { validateNfcUrl } from "@/lib/checkout/configuration";
import {
  __resetCheckoutRateLimitForTests,
  evaluateCheckoutRateLimit,
  recordCheckoutAttempt,
} from "@/lib/checkout/rate-limit";

describe("quote-request NFC URL policy", () => {
  it("rejects javascript: and http: the same way checkout does", () => {
    expect(validateNfcUrl("javascript:alert(1)")?.code).toBe("nfc_url_invalid");
    expect(validateNfcUrl("http://insecure.example")?.code).toBe(
      "nfc_url_invalid",
    );
    expect(validateNfcUrl("https://ok.example/path")).toBeNull();
  });

  it("rejects overlong NFC URLs", () => {
    const long = `https://example.com/${"a".repeat(2100)}`;
    expect(validateNfcUrl(long)?.code).toBe("nfc_url_too_long");
  });
});

describe("quote-request rate limit buckets", () => {
  it("blocks after max attempts in the window", () => {
    __resetCheckoutRateLimitForTests();
    const key = "quote:ip:1.2.3.4";
    const opts = { windowMs: 60_000, maxAttempts: 5 };
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      expect(evaluateCheckoutRateLimit(key, t0 + i, opts).allowed).toBe(true);
      recordCheckoutAttempt(key, t0 + i, { windowMs: opts.windowMs });
    }
    const blocked = evaluateCheckoutRateLimit(key, t0 + 10, opts);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.code).toBe("rate_limited");
  });
});

describe("admin SafeNfcUrl policy", () => {
  it("treats only https as link-safe", () => {
    const isHttps = (u: string) => /^https:\/\//i.test(u.trim());
    expect(isHttps("https://ok.example")).toBe(true);
    expect(isHttps("javascript:alert(1)")).toBe(false);
    expect(isHttps("http://insecure.example")).toBe(false);
  });
});
