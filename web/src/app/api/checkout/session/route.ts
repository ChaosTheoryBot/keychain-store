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
import { assertStoreNozzle } from "@/config/nozzle";

export const dynamic = "force-dynamic";

const lineSchema = z.object({
  designId: z.string().uuid().nullable().optional(),
  quantity: z.number().int().positive().max(99),
  nfcEnabled: z.boolean(),
  nfcUrl: z.string().max(2048).nullable().optional(),
  notes: z.string().max(500).optional(),
  shape: z.enum(["contour", "shape"]).optional(),
  cornerRoundness: z.number().min(0).max(1).optional(),
  holePlacement: z
    .enum([
      "top",
      "left",
      "right",
      "bottom",
      "top_left",
      "top_right",
      "bottom_left",
      "bottom_right",
      "corner",
    ])
    .optional(),
  nozzleMm: z.number().positive().optional(),
});

const bodySchema = z
  .object({
    email: z.string().email(),
    createAccount: z.boolean().optional(),
    guestToken: z.string().min(1).optional().nullable(),
    shippingAddress: z.record(z.string(), z.unknown()).optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
    lines: z.array(lineSchema).min(1).max(20).optional(),
    /** Legacy single-line checkout. */
    configuration: z.unknown().optional(),
    nozzleMm: z.number().positive().optional(),
  })
  .refine((b) => (b.lines && b.lines.length > 0) || b.configuration != null, {
    message: "lines or configuration required",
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
  const rawBody = await request.json().catch(() => null);
  const nozzle = assertStoreNozzle(rawBody);
  if (!nozzle.ok) {
    return NextResponse.json(
      { error: nozzle.error, code: nozzle.code },
      { status: 400 },
    );
  }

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
    parsed = bodySchema.parse(rawBody);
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
      createAccount: parsed.createAccount,
      guestToken: parsed.guestToken,
      shippingAddress: parsed.shippingAddress,
      notes: parsed.notes,
      lines: parsed.lines,
      configuration: parsed.configuration,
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
