/**
 * In-memory checkout attempt rate limit (per key: IP and/or email).
 * Suitable for single-instance / Workers isolate; fail-closed on abuse.
 */

export type CheckoutRateDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: "rate_limited";
      message: string;
      retryAfterMs: number;
    };

type Bucket = {
  windowStartMs: number;
  count: number;
};

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 5;

const buckets = new Map<string, Bucket>();

/** Test helper. */
export function __resetCheckoutRateLimitForTests(): void {
  buckets.clear();
}

export function evaluateCheckoutRateLimit(
  key: string,
  nowMs = Date.now(),
  opts?: { windowMs?: number; maxAttempts?: number },
): CheckoutRateDecision {
  const windowMs = opts?.windowMs ?? DEFAULT_WINDOW_MS;
  const maxAttempts = opts?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const bucket = buckets.get(key);
  if (!bucket || nowMs - bucket.windowStartMs >= windowMs) {
    return { allowed: true };
  }
  if (bucket.count >= maxAttempts) {
    const retryAfterMs = windowMs - (nowMs - bucket.windowStartMs);
    return {
      allowed: false,
      code: "rate_limited",
      message: "Too many checkout attempts. Please wait and try again.",
      retryAfterMs: Math.max(1_000, retryAfterMs),
    };
  }
  return { allowed: true };
}

export function recordCheckoutAttempt(key: string, nowMs = Date.now(), opts?: {
  windowMs?: number;
}): void {
  const windowMs = opts?.windowMs ?? DEFAULT_WINDOW_MS;
  const bucket = buckets.get(key);
  if (!bucket || nowMs - bucket.windowStartMs >= windowMs) {
    buckets.set(key, { windowStartMs: nowMs, count: 1 });
    return;
  }
  bucket.count += 1;
}

export function checkoutRateLimitKeys(opts: {
  ip: string | null;
  email: string;
}): string[] {
  const email = opts.email.trim().toLowerCase();
  const keys = [`email:${email}`];
  if (opts.ip) keys.push(`ip:${opts.ip}`);
  return keys;
}
