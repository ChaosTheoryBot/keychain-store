import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { uuidLike } from "@/lib/validation/uuid";

export const dynamic = "force-dynamic";

const tierSchema = z.object({
  id: uuidLike.optional(),
  product_id: uuidLike,
  name: z.string().min(1).max(120),
  min_qty: z.number().int().positive(),
  max_qty: z.number().int().positive().nullable(),
  unit_price_cents: z.number().int().nonnegative(),
  nfc_surcharge_cents: z.number().int().nonnegative().default(0),
  complexity_surcharge_cents: z.number().int().nonnegative().optional().default(0),
  sort_order: z.number().int().default(0),
  is_active: z.boolean().default(true),
});

const discountSchema = z.object({
  id: uuidLike.optional(),
  product_id: uuidLike.nullable().optional(),
  code: z.string().max(64).nullable().optional(),
  name: z.string().min(1).max(120),
  percent_off: z.number().positive().max(100).nullable().optional(),
  amount_off_cents: z.number().int().positive().nullable().optional(),
  is_active: z.boolean().default(true),
  starts_at: z.string().datetime().nullable().optional(),
  ends_at: z.string().datetime().nullable().optional(),
});

export async function GET() {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }
  const supabase = await createClient();
  const [tiers, discounts] = await Promise.all([
    supabase.from("pricing_tiers").select("*").order("sort_order"),
    supabase.from("pricing_discounts").select("*").order("created_at", {
      ascending: false,
    }),
  ]);
  if (tiers.error) {
    return NextResponse.json({ error: tiers.error.message }, { status: 500 });
  }
  return NextResponse.json({
    tiers: tiers.data ?? [],
    discounts: discounts.data ?? [],
  });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const kind = (json as { kind?: string }).kind;
  const supabase = await createClient();

  if (kind === "tier") {
    const parsed = tierSchema.safeParse((json as { tier?: unknown }).tier);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid tier" }, { status: 400 });
    }
    const row = { ...parsed.data };
    delete (row as { id?: string }).id;
    let result;
    if (parsed.data.id) {
      result = await supabase
        .from("pricing_tiers")
        .update(row)
        .eq("id", parsed.data.id)
        .select("*")
        .maybeSingle();
    } else {
      result = await supabase.from("pricing_tiers").insert(row).select("*").single();
    }
    if (result.error) {
      return NextResponse.json({ error: result.error.message }, { status: 500 });
    }
    await supabase.from("audit_logs").insert({
      actor_id: authz.user.id,
      action: parsed.data.id ? "pricing.tier_update" : "pricing.tier_create",
      entity_type: "pricing_tier",
      entity_id: result.data?.id ?? null,
      metadata: { name: parsed.data.name },
    });
    return NextResponse.json({ tier: result.data });
  }

  if (kind === "discount") {
    const parsed = discountSchema.safeParse(
      (json as { discount?: unknown }).discount,
    );
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid discount" }, { status: 400 });
    }
    if (
      (parsed.data.percent_off == null) ===
      (parsed.data.amount_off_cents == null)
    ) {
      return NextResponse.json(
        { error: "Provide exactly one of percent_off or amount_off_cents" },
        { status: 400 },
      );
    }
    const row = {
      product_id: parsed.data.product_id ?? null,
      code: parsed.data.code ?? null,
      name: parsed.data.name,
      percent_off: parsed.data.percent_off ?? null,
      amount_off_cents: parsed.data.amount_off_cents ?? null,
      is_active: parsed.data.is_active,
      starts_at: parsed.data.starts_at ?? null,
      ends_at: parsed.data.ends_at ?? null,
    };
    let result;
    if (parsed.data.id) {
      result = await supabase
        .from("pricing_discounts")
        .update(row)
        .eq("id", parsed.data.id)
        .select("*")
        .maybeSingle();
    } else {
      result = await supabase
        .from("pricing_discounts")
        .insert(row)
        .select("*")
        .single();
    }
    if (result.error) {
      return NextResponse.json({ error: result.error.message }, { status: 500 });
    }
    await supabase.from("audit_logs").insert({
      actor_id: authz.user.id,
      action: parsed.data.id
        ? "pricing.discount_update"
        : "pricing.discount_create",
      entity_type: "pricing_discount",
      entity_id: result.data?.id ?? null,
      metadata: { name: parsed.data.name },
    });
    return NextResponse.json({ discount: result.data });
  }

  return NextResponse.json({ error: "kind must be tier or discount" }, { status: 400 });
}
