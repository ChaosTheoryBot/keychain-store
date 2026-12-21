import { NextResponse } from "next/server";
import { z } from "zod";
import {
  configurationInputSchema,
  validateConfiguration,
  type ProductConstraints,
} from "@/lib/checkout/configuration";
import { quotePrice, formatUsd } from "@/lib/pricing/engine";
import { loadPricingDiscounts } from "@/lib/pricing/load";
import { catalogTierRows } from "@/config/pricing-2d";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import {
  CATALOG_THICKNESS_MM,
  PRINT_DEFAULTS,
} from "@/config/print-defaults";
import { loadAvailableFilaments } from "@/lib/studio/load-filaments";
import { uuidLike } from "@/lib/validation/uuid";
import { quoteCart } from "@/lib/cart/quote-lines";
import type { CartLine } from "@/lib/cart/types";
import { STORE_NOZZLE_MM, assertStoreNozzle } from "@/config/nozzle";
import { normalizeLoopSide } from "@/lib/preview/plate-geometry";

export const dynamic = "force-dynamic";

const lineSchema = z.object({
  id: z.string().max(80).optional(),
  designId: z.string().max(80).optional().nullable(),
  quantity: z.number().int().positive(),
  nfcEnabled: z.boolean(),
  shape: z.string().max(32).optional(),
  cornerRoundness: z.number().min(0).max(1).optional(),
  holePlacement: z.string().max(32).optional(),
  unitPriceCents: z.number().optional(),
  lineTotalCents: z.number().optional(),
});

const bodySchema = z.object({
  productId: uuidLike.optional(),
  quantity: z.number().int().positive().optional(),
  nfcEnabled: z.boolean().optional(),
  complexity: z.boolean().optional(),
  discountCode: z.string().max(64).optional().nullable(),
  /** Optional full configuration — validated so unsupported combos block quoting. */
  configuration: configurationInputSchema.partial().optional(),
  /** Cart lines. Client-submitted prices are ignored. */
  lines: z.array(lineSchema).min(1).max(50).optional(),
  nozzleMm: z.number().positive().optional(),
});

function toCartLine(
  line: z.infer<typeof lineSchema>,
  index: number,
): CartLine {
  return {
    id: line.id ?? `quote-${index}`,
    designId: line.designId?.trim() || `quote-${index}`,
    previewUrl: null,
    quantity: line.quantity,
    nfcEnabled: line.nfcEnabled,
    nfcUrl: "",
    notes: "",
    shape: line.shape === "shape" ? "shape" : "contour",
    cornerRoundness:
      typeof line.cornerRoundness === "number" ? line.cornerRoundness : 0.35,
    holePlacement: normalizeLoopSide(line.holePlacement),
    addedAt: "1970-01-01T00:00:00.000Z",
  };
}

/**
 * Server-side price quote. Uses centralized catalog tiers; never trusts client prices.
 */
export async function POST(request: Request) {
  const rawBody = await request.json().catch(() => null);
  const nozzle = assertStoreNozzle(rawBody);
  if (!nozzle.ok) {
    return NextResponse.json(
      { error: nozzle.error, code: nozzle.code },
      { status: 400 },
    );
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(rawBody);
  } catch {
    return NextResponse.json(
      { error: "Invalid quote request", code: "invalid_body" },
      { status: 400 },
    );
  }

  if (parsed.lines && parsed.lines.length > 0) {
    const cart = quoteCart(parsed.lines.map(toCartLine));
    return NextResponse.json({
      subtotalCents: cart.subtotalCents,
      needsCustomQuote: cart.needsCustomQuote,
      checkoutOk: cart.checkoutOk,
      display: { total: formatUsd(cart.subtotalCents) },
      lines: cart.lines.map(({ line, quote }) => ({
        designId: line.designId,
        quantity: line.quantity,
        nfcEnabled: line.nfcEnabled,
        quote,
      })),
    });
  }

  if (parsed.quantity == null || parsed.nfcEnabled == null) {
    return NextResponse.json(
      { error: "Invalid quote request", code: "invalid_body" },
      { status: 400 },
    );
  }

  const productId = parsed.productId ?? DEFAULT_PRODUCT_ID;
  const { configured } = getPublicSupabaseEnv();

  // Multicolor (≤4 AMS) carries NO surcharge — never price by color count.
  const complexity = false;
  if (parsed.configuration && configured) {
    const supabase = await createClient();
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
        widthMm: PRINT_DEFAULTS.widthMm,
        heightMm: PRINT_DEFAULTS.heightMm,
        thicknessMm: CATALOG_THICKNESS_MM,
      },
      shape: parsed.configuration.shape ?? "contour",
      holePlacement: parsed.configuration.holePlacement ?? "top",
      cornerRoundness: parsed.configuration.cornerRoundness ?? 0.35,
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
      nozzleMm: parsed.configuration.nozzleMm ?? parsed.nozzleMm ?? STORE_NOZZLE_MM,
    });

    if (full.success) {
      const filaments = await loadAvailableFilaments(supabase);
      const validated = validateConfiguration(
        full.data,
        (pc?.constraints ?? null) as ProductConstraints | null,
        filaments,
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
    let discounts: Awaited<ReturnType<typeof loadPricingDiscounts>> = [];
    if (configured) {
      const supabase = await createClient();
      const { data: product } = await supabase
        .from("products")
        .select("id, is_active")
        .eq("id", productId)
        .maybeSingle();

      if (product && !product.is_active) {
        return NextResponse.json(
          { error: "Product not found", code: "product_not_found" },
          { status: 404 },
        );
      }
      discounts = await loadPricingDiscounts(supabase, productId);
    }

    const result = quotePrice(
      catalogTierRows(productId),
      {
        productId,
        quantity: parsed.quantity,
        nfcEnabled: parsed.nfcEnabled,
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
        total: formatUsd(result.quote.totalCents),
        nfc: formatUsd(result.quote.nfcSurchargeCents),
        complexity: formatUsd(result.quote.complexitySurchargeCents),
        discount: formatUsd(result.quote.discountCents),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Quote failed";
    return NextResponse.json(
      { error: message, code: "quote_failed" },
      { status: 500 },
    );
  }
}
