import { NextResponse } from "next/server";
import { z } from "zod";
import { issueGuestCheckoutToken } from "@/lib/checkout/guest-token";
import {
  checkoutRateLimitKeys,
  evaluateCheckoutRateLimit,
  recordCheckoutAttempt,
} from "@/lib/checkout/rate-limit";
import { getPublicSupabaseEnv } from "@/lib/env";
import { getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  email: z.string().email(),
});

function clientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("cf-connecting-ip")?.trim() || null;
}

/**
 * Mint a short-lived signed guest checkout token bound to email.
 * Signed-in users do not need this — they use their session instead.
 */
export async function POST(request: Request) {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json(
      { error: "Supabase is not configured.", code: "not_configured" },
      { status: 503 },
    );
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json(
      { error: "Invalid request", code: "invalid_body" },
      { status: 400 },
    );
  }

  const user = await getSessionUser();
  if (user?.id) {
    return NextResponse.json({
      ok: true,
      guestToken: null,
      mode: "authenticated",
      message: "Signed-in session is enough for checkout.",
    });
  }

  const ip = clientIp(request);
  const rateKeys = checkoutRateLimitKeys({ ip, email: parsed.email }).map(
    (k) => `guest-token:${k}`,
  );
  for (const key of rateKeys) {
    const decision = evaluateCheckoutRateLimit(key);
    if (!decision.allowed) {
      return NextResponse.json(
        { error: decision.message, code: decision.code },
        {
          status: 429,
          headers: {
            "Retry-After": String(Math.ceil(decision.retryAfterMs / 1000)),
          },
        },
      );
    }
  }

  const issued = issueGuestCheckoutToken({ email: parsed.email });
  for (const key of rateKeys) {
    recordCheckoutAttempt(key);
  }

  if (!issued.ok) {
    return NextResponse.json(
      { error: issued.error, code: issued.code },
      { status: issued.code === "guest_secret_missing" ? 503 : 400 },
    );
  }

  return NextResponse.json({
    ok: true,
    guestToken: issued.token,
    expiresAtMs: issued.expiresAtMs,
    mode: "guest",
  });
}
