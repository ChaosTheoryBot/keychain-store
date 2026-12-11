import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";

export type GuestTokenIssue =
  | { ok: true; token: string; expiresAtMs: number }
  | { ok: false; code: string; error: string };

export type GuestTokenVerify =
  | { ok: true; email: string; exp: number }
  | { ok: false; code: string; error: string };

type GuestPayload = {
  email: string;
  exp: number;
  nonce: string;
  v: 1;
};

let testSecretOverride: string | null = null;

/** Test-only: clear in-memory secret override. */
export function __resetGuestTokenSecretsForTests(): void {
  testSecretOverride = null;
}

function resolveGuestSecret(): string | null {
  if (testSecretOverride) return testSecretOverride;
  const dedicated = process.env.CHECKOUT_GUEST_SECRET?.trim();
  if (dedicated) return dedicated;
  // Fallback: service role is already required for order writes.
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (service) return `guest-checkout:${service}`;
  return null;
}

function b64url(buf: Buffer | string): string {
  const b = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return b
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromB64url(s: string): Buffer {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const normalized = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(normalized, "base64");
}

function sign(body: string, secret: string): string {
  return b64url(createHmac("sha256", secret).update(body).digest());
}

function safeEqualB64(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Issue a short-lived signed guest checkout token bound to email.
 */
export function issueGuestCheckoutToken(opts: {
  email: string;
  nowMs?: number;
  ttlMs?: number;
  secret?: string;
}): GuestTokenIssue {
  const email = opts.email.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, code: "invalid_email", error: "A valid email is required." };
  }

  if (opts.secret) testSecretOverride = opts.secret;
  const secret = opts.secret ?? resolveGuestSecret();
  if (!secret) {
    return {
      ok: false,
      code: "guest_secret_missing",
      error: "Guest checkout is not configured on this server.",
    };
  }

  const nowMs = opts.nowMs ?? Date.now();
  const ttlMs = opts.ttlMs ?? 15 * 60 * 1000;
  const payload: GuestPayload = {
    v: 1,
    email,
    exp: nowMs + ttlMs,
    nonce: randomBytes(16).toString("hex"),
  };
  const body = b64url(JSON.stringify(payload));
  const sig = sign(body, secret);
  return {
    ok: true,
    token: `${body}.${sig}`,
    expiresAtMs: payload.exp,
  };
}

/**
 * Verify guest token signature, expiry, and email binding.
 */
export function verifyGuestCheckoutToken(
  token: string | null | undefined,
  opts: { email: string; nowMs?: number; secret?: string },
): GuestTokenVerify {
  if (!token || typeof token !== "string" || !token.includes(".")) {
    return {
      ok: false,
      code: "guest_token_required",
      error: "A valid guest checkout token or signed-in session is required.",
    };
  }

  if (opts.secret) testSecretOverride = opts.secret;
  const secret = opts.secret ?? resolveGuestSecret();
  if (!secret) {
    return {
      ok: false,
      code: "guest_secret_missing",
      error: "Guest checkout is not configured on this server.",
    };
  }

  const [body, sig] = token.split(".");
  if (!body || !sig) {
    return {
      ok: false,
      code: "guest_token_invalid",
      error: "Invalid guest checkout token.",
    };
  }

  const expected = sign(body, secret);
  if (!safeEqualB64(sig, expected)) {
    return {
      ok: false,
      code: "guest_token_invalid",
      error: "Invalid guest checkout token.",
    };
  }

  let payload: GuestPayload;
  try {
    payload = JSON.parse(fromB64url(body).toString("utf8")) as GuestPayload;
  } catch {
    return {
      ok: false,
      code: "guest_token_invalid",
      error: "Invalid guest checkout token.",
    };
  }

  if (payload.v !== 1 || typeof payload.email !== "string" || typeof payload.exp !== "number") {
    return {
      ok: false,
      code: "guest_token_invalid",
      error: "Invalid guest checkout token.",
    };
  }

  const nowMs = opts.nowMs ?? Date.now();
  if (payload.exp < nowMs) {
    return {
      ok: false,
      code: "guest_token_expired",
      error: "Guest checkout token expired. Request a new one.",
    };
  }

  const email = opts.email.trim().toLowerCase();
  if (payload.email !== email) {
    return {
      ok: false,
      code: "guest_token_email_mismatch",
      error: "Guest checkout token does not match this email.",
    };
  }

  return { ok: true, email: payload.email, exp: payload.exp };
}
