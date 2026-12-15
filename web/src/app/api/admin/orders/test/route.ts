import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import {
  createTestOrder,
  deleteTestOrders,
  FAKE_SHIPPING_ADDRESSES,
  TEST_ORDER_PRESETS,
} from "@/lib/admin/test-orders";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Prefer service role; fall back to the owner session (RLS allows owner insert + TEST delete). */
async function writerClient() {
  return createServiceRoleClient() ?? (await createClient());
}

const shippingSchema = z.object({
  name: z.string().min(1).max(120),
  line1: z.string().min(1).max(200),
  line2: z.string().max(200).nullable().optional(),
  city: z.string().min(1).max(100),
  state: z.string().max(50),
  postal: z.string().min(1).max(20),
  country: z.string().min(2).max(2),
});

const createBodySchema = z.object({
  preset: z.enum(TEST_ORDER_PRESETS),
  shippingAddress: shippingSchema.optional(),
  addressIndex: z.number().int().min(0).max(FAKE_SHIPPING_ADDRESSES.length - 1).optional(),
});

const deleteBodySchema = z.object({
  /** When omitted / null, deletes all test orders. */
  orderId: z.string().uuid().optional().nullable(),
  deleteAll: z.boolean().optional(),
});

/**
 * Owner-only: create a fake/test order (no Stripe, no emails).
 */
export async function POST(request: Request) {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }

  let parsed: z.infer<typeof createBodySchema>;
  try {
    parsed = createBodySchema.parse(await request.json());
  } catch {
    return NextResponse.json(
      { error: "Invalid body", code: "invalid_body" },
      { status: 400 },
    );
  }

  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json(
      { error: "Supabase is not configured.", code: "not_configured" },
      { status: 503 },
    );
  }

  const writer = await writerClient();
  if (!writer) {
    return NextResponse.json(
      { error: "Database client unavailable.", code: "db_unavailable" },
      { status: 503 },
    );
  }

  const shipping =
    parsed.shippingAddress ??
    (parsed.addressIndex != null
      ? FAKE_SHIPPING_ADDRESSES[parsed.addressIndex]
      : undefined);

  const result = await createTestOrder(writer, {
    preset: parsed.preset,
    actorId: authz.user.id,
    shippingAddress: shipping,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: result.status },
    );
  }

  return NextResponse.json({
    ok: true,
    orderId: result.orderId,
    publicToken: result.publicToken,
    preset: result.preset,
    isQuote: result.isQuote,
    totalCents: result.totalCents,
  });
}

/**
 * Owner-only: delete one test order or all test orders.
 */
export async function DELETE(request: Request) {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }

  let parsed: z.infer<typeof deleteBodySchema> = {};
  try {
    const text = await request.text();
    if (text.trim()) {
      parsed = deleteBodySchema.parse(JSON.parse(text));
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid body", code: "invalid_body" },
      { status: 400 },
    );
  }

  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json(
      { error: "Supabase is not configured.", code: "not_configured" },
      { status: 503 },
    );
  }

  const writer = await writerClient();
  if (!writer) {
    return NextResponse.json(
      { error: "Database client unavailable.", code: "db_unavailable" },
      { status: 503 },
    );
  }

  if (!parsed.orderId && !parsed.deleteAll) {
    return NextResponse.json(
      {
        error: "Provide orderId to delete one TEST order, or deleteAll: true.",
        code: "invalid_body",
      },
      { status: 400 },
    );
  }

  const result = await deleteTestOrders(writer, {
    actorId: authz.user.id,
    orderId: parsed.deleteAll ? null : parsed.orderId,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: result.status },
    );
  }

  return NextResponse.json({
    ok: true,
    deletedCount: result.deletedCount,
    deletedIds: result.deletedIds,
  });
}
