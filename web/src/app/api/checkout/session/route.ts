import { NextResponse } from "next/server";
import { z } from "zod";
import { createCheckoutSession } from "@/lib/checkout/create-session";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  email: z.string().email(),
  configuration: z.unknown(),
  createAccount: z.boolean().optional(),
});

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
  const supabase = await createClient();

  const result = await createCheckoutSession(supabase, {
    input: {
      email: parsed.email,
      configuration: parsed.configuration,
      createAccount: parsed.createAccount,
    },
    user,
    serviceClient: service,
  });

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
