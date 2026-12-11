import { NextResponse } from "next/server";
import { z } from "zod";
import {
  configurationInputSchema,
  validateConfiguration,
  type ProductConstraints,
} from "@/lib/checkout/configuration";
import { quotePrice, formatUsd } from "@/lib/pricing/engine";
import { loadPricingDiscounts, loadPricingTiers } from "@/lib/pricing/load";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import { uuidLike } from "@/lib/validation/uuid";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  productId: uuidLike.optional(),
  quantity: z.number().int().positive(),
  nfcEnabled: z.boolean(),
  namePersonalizationEnabled: z.boolean().optional().default(false),
  complexity: z.boolean().optional(),
  discountCode: z.string().max(64).optional().nullable(),
  /** Optional full configuration — validated so unsupported combos block quoting. */
  configuration: configurationInputSchema.partial().optional(),
});

/**
 * Server-side price quote. Reads tiers from DB; never trusts client prices.
 */
export async function POST(request: Request) {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json(
      {
        error: "Supabase is not configured; pricing cannot be loaded.",
        code: "not_configured",
      },
      { status: 503 },
    );
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json(
      { error: "Invalid quote request", code: "invalid_body" },
      { status: 400 },
    );
  }

  const productId = parsed.productId ?? DEFAULT_PRODUCT_ID;
  const supabase = await createClient();

  const { data: product } = await supabase
    .from("products")
    .select("id, is_active")
    .eq("id", productId)
    .maybeSingle();

  if (!product?.is_active) {
    return NextResponse.json(
      { error: "Product not found", code: "product_not_found" },
      { status: 404 },
    );
  }

  // Multicolor (≤4 AMS) carries NO surcharge — never price by color count.
  const complexity = false;
  if (parsed.configuration) {
    const { data: pc } = await supabase
      .from("product_configurations")
      .select("constraints")
      .eq("product_id", productId)
      .eq("is_default", true)
      .maybeSingle();

    const full = configurationInputSchema.safeParse({
      productId,
      font: parsed.configuration.font ?? "Outfit",
      palette: parsed.configuration.palette ?? [
        { hex: "#F5F5F0", filamentName: "White" },
      ],
      size: parsed.configuration.size ?? {
        widthMm: 60,
        heightMm: 60,
        thicknessMm: 4,
      },
      shape: parsed.configuration.shape ?? "silhouette",
      holePlacement: parsed.configuration.holePlacement ?? "top_center",
      quantity: parsed.quantity,
      nfc: parsed.configuration.nfc ?? {
        enabled: parsed.nfcEnabled,
        targetUrl: null,
        mountType: "none",
      },
      text: parsed.configuration.text ?? "",
      notes: parsed.configuration.notes ?? "",
      discountCode: parsed.discountCode,
      complexity: false,
    });

    if (full.success) {
      const validated = validateConfiguration(
        full.data,
        (pc?.constraints ?? null) as ProductConstraints | null,
      );
      if (!validated.ok) {
        return NextResponse.json(
          {
            error: "Unsupported configuration",
            code: "unsupported_combination",
            issues: validated.issues,
          },
          { status: 400 },
        );
      }
    }
  }

  try {
    const tiers = await loadPricingTiers(supabase, productId);
    const discounts = await loadPricingDiscounts(supabase, productId);
    const namePersonalizationEnabled =
      parsed.namePersonalizationEnabled ||
      Boolean(parsed.configuration?.namePersonalization?.enabled);

    const result = quotePrice(
      tiers,
      {
        productId,
        quantity: parsed.quantity,
        nfcEnabled: parsed.nfcEnabled,
        namePersonalizationEnabled,
        complexity,
        discountCode: parsed.discountCode,
      },
      discounts,
    );

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, code: result.code },
        { status: 400 },
      );
    }

    return NextResponse.json({
      quote: result.quote,
      display: {
        unit: formatUsd(result.quote.unitPriceCents),
        effectiveUnit: formatUsd(result.quote.effectiveUnitCents),
        base: formatUsd(result.quote.baseSubtotalCents),
        total: formatUsd(result.quote.totalCents),
        nfc: formatUsd(result.quote.nfcSubtotalCents),
        name: formatUsd(result.quote.nameSubtotalCents),
        complexity: formatUsd(result.quote.complexitySurchargeCents),
        discount: formatUsd(result.quote.discountCents),
        minOrder: formatUsd(result.quote.minOrderSubtotalCents),
      },
      warnings: result.quote.meetsMinOrder
        ? []
        : [
            {
              code: "min_order_subtotal",
              message: `Minimum order is ${formatUsd(result.quote.minOrderSubtotalCents)} before shipping.`,
            },
          ],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Quote failed";
    return NextResponse.json(
      { error: message, code: "quote_failed" },
      { status: 500 },
    );
  }
}
