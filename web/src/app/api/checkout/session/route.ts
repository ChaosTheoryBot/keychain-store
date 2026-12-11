import { NextResponse } from "next/server";
import { z } from "zod";
import { createCheckoutSession } from "@/lib/checkout/create-session";
import {
  checkoutRateLimitKeys,
  evaluateCheckoutRateLimit,
  recordCheckoutAttempt,
} from "@/lib/checkout/rate-limit";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  email: z.string().email(),
  configuration: z.unknown(),
  createAccount: z.boolean().optional(),
  guestToken: z.string().min(1).optional().nullable(),
});

function clientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("cf-connecting-ip")?.trim() || null;
}

export async function POST(request: Request) {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json(
      {
        error: "Supabase is not configured.",
        code: "not_configured",
      },
      { status: 503 },
    );
  }

  const service = createServiceRoleClient();
  if (!service) {
    return NextResponse.json(
      {
        error:
          "Server is missing SUPABASE_SERVICE_ROLE_KEY required for order creation.",
        code: "service_role_missing",
      },
      { status: 503 },
    );
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json(
      { error: "Invalid checkout request", code: "invalid_body" },
      { status: 400 },
    );
  }

  const user = await getSessionUser();
  const ip = clientIp(request);
  const rateKeys = checkoutRateLimitKeys({ ip, email: parsed.email });
  for (const key of rateKeys) {
    const decision = evaluateCheckoutRateLimit(key);
    if (!decision.allowed) {
      return NextResponse.json(
        { error: decision.message, code: decision.code },
        {
          status: 429,
          headers: { "Retry-After": String(Math.ceil(decision.retryAfterMs / 1000)) },
        },
      );
    }
  }

  const supabase = await createClient();

  const result = await createCheckoutSession(supabase, {
    input: {
      email: parsed.email,
      configuration: parsed.configuration,
      createAccount: parsed.createAccount,
      guestToken: parsed.guestToken,
    },
    user,
    serviceClient: service,
  });

  for (const key of rateKeys) {
    recordCheckoutAttempt(key);
  }

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        code: result.code,
        issues: result.issues,
      },
      { status: result.status },
    );
  }

  return NextResponse.json({
    orderId: result.orderId,
    publicToken: result.publicToken,
    checkoutUrl: result.checkoutUrl,
    sessionId: result.sessionId,
    quoteTotalCents: result.quoteTotalCents,
  });
}
