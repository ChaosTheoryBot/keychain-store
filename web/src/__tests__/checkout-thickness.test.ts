import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CATALOG_THICKNESS_MM,
  PRINT_DEFAULTS,
} from "@/config/print-defaults";
import { FALLBACK_CONSTRAINTS } from "@/config/product";
import { cartLineToConfiguration } from "@/lib/checkout/cart-line-configuration";
import {
  configurationInputSchema,
  validateConfiguration,
} from "@/lib/checkout/configuration";
import { createCheckoutSession } from "@/lib/checkout/create-session";
import { resetStripeClientForTests } from "@/lib/stripe/client";

/** Live catalog lock from production product_configurations. */
const LIVE_CATALOG_CONSTRAINTS = {
  ...FALLBACK_CONSTRAINTS,
  min_width_mm: 25,
  max_width_mm: 75,
  min_height_mm: 25,
  max_height_mm: 75,
  min_thickness_mm: 4,
  max_thickness_mm: 4,
};

const NFC_LINE = {
  designId: "147b7d92-0000-4000-8000-000000000001",
  quantity: 1,
  nfcEnabled: true,
  nfcUrl: "https://example.com/menu",
  shape: "contour" as const,
  cornerRoundness: 0.35,
  holePlacement: "top" as const,
};

describe("cart checkout thickness", () => {
  it("keeps the 2 mm 2D backing default separate from catalog print thickness", () => {
    expect(PRINT_DEFAULTS.thicknessMm).toBe(2);
    expect(CATALOG_THICKNESS_MM).toBe(4);
  });

  it("rejects the 2 mm backing thickness against the live 4 to 4 mm catalog lock", () => {
    const parsed = configurationInputSchema.parse({
      productId: "11111111-1111-1111-1111-111111111111",
      size: {
        widthMm: PRINT_DEFAULTS.widthMm,
        heightMm: PRINT_DEFAULTS.heightMm,
        thicknessMm: PRINT_DEFAULTS.thicknessMm,
      },
      shape: "contour",
      holePlacement: "top",
      quantity: 1,
      nfc: {
        enabled: true,
        targetUrl: "https://example.com/menu",
        mountType: "surface",
      },
    });
    const result = validateConfiguration(parsed, LIVE_CATALOG_CONSTRAINTS);
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "thickness_out_of_range",
          message: "Thickness must be between 4 and 4 mm.",
        }),
      ]),
    );
  });

  it("builds a qty 1 NFC cart line that the live catalog accepts", () => {
    const parsed = configurationInputSchema.parse(
      cartLineToConfiguration(NFC_LINE, null),
    );
    expect(parsed.size.thicknessMm).toBe(CATALOG_THICKNESS_MM);
    expect(parsed.quantity).toBe(1);
    expect(parsed.nfc.enabled).toBe(true);

    const result = validateConfiguration(parsed, LIVE_CATALOG_CONSTRAINTS);
    expect(result.ok).toBe(true);
    expect(result.snapshot.size).toEqual({
      widthMm: 75,
      heightMm: 75,
      thicknessMm: 4,
    });
  });
});

type QueryResult = { data: unknown; error: null };

function createQuery(result: QueryResult) {
  const query: Record<string, unknown> = {};
  const self = () => query;
  query.select = self;
  query.eq = self;
  query.or = async () => result;
  query.order = async () => result;
  query.insert = self;
  query.update = self;
  query.delete = self;
  query.maybeSingle = async () => result;
  query.single = async () => result;
  query.then = (
    resolve: (value: QueryResult) => unknown,
    reject?: (reason: unknown) => unknown,
  ) => Promise.resolve(result).then(resolve, reject);
  return query;
}

function createCheckoutSupabase(opts: {
  designId: string;
  userId: string;
  snapshots: Record<string, unknown>[];
}) {
  const orderId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  return {
    from(table: string) {
      if (table === "filament_inventory") {
        return createQuery({
          data: [
            {
              id: "fil-white",
              color_name: "White",
              color_hex: "#F5F5F0",
              brand: "Owner",
            },
          ],
          error: null,
        });
      }
      if (table === "products") {
        return createQuery({
          data: {
            id: "11111111-1111-1111-1111-111111111111",
            slug: "custom-keychain",
            name: "Custom Keychain",
            is_active: true,
            base_price_cents: 1499,
          },
          error: null,
        });
      }
      if (table === "product_configurations") {
        return createQuery({
          data: {
            id: "45baae14-77ad-415a-8bda-460eae6f747f",
            is_active: true,
            constraints: {
              min_width_mm: 25,
              max_width_mm: 75,
              min_height_mm: 25,
              max_height_mm: 75,
              min_thickness_mm: 4,
              max_thickness_mm: 4,
            },
          },
          error: null,
        });
      }
      if (table === "designs") {
        return createQuery({
          data: { id: opts.designId, user_id: opts.userId, status: "approved" },
          error: null,
        });
      }
      if (table === "pricing_tiers") {
        return createQuery({
          data: [
            {
              id: "tier-1",
              product_id: "11111111-1111-1111-1111-111111111111",
              name: "Single",
              min_qty: 1,
              max_qty: 4,
              unit_price_cents: 1499,
              nfc_surcharge_cents: 300,
              complexity_surcharge_cents: 0,
              sort_order: 1,
              is_active: true,
            },
          ],
          error: null,
        });
      }
      if (table === "pricing_discounts") {
        return createQuery({ data: [], error: null });
      }
      if (table === "orders") {
        return createQuery({
          data: { id: orderId, public_token: "tok_checkout_thickness" },
          error: null,
        });
      }
      if (table === "order_items") {
        return {
          ...createQuery({
            data: { id: "item-checkout-thickness" },
            error: null,
          }),
          insert(row: { configuration_snapshot?: Record<string, unknown> }) {
            if (row.configuration_snapshot) {
              opts.snapshots.push(row.configuration_snapshot);
            }
            return createQuery({
              data: { id: "item-checkout-thickness" },
              error: null,
            });
          },
        };
      }
      return createQuery({ data: {}, error: null });
    },
  };
}

describe("NFC studio cart checkout session", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    resetStripeClientForTests();
  });

  it("creates a Stripe checkout URL for a qty 1 NFC studio line", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_checkout_thickness");
    vi.stubEnv("NODE_ENV", "test");
    resetStripeClientForTests();

    const sessionsCreate = vi.fn(async () => ({
      id: "cs_test_checkout_thickness",
      url: "https://checkout.stripe.com/c/pay/cs_test_checkout_thickness",
    }));
    vi.spyOn(await import("@/lib/stripe/client"), "getStripe").mockReturnValue({
      checkout: { sessions: { create: sessionsCreate } },
    } as never);

    const snapshots: Record<string, unknown>[] = [];
    const designId = "147b7d92-0000-4000-8000-000000000001";
    const userId = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
    const supabase = createCheckoutSupabase({ designId, userId, snapshots });

    const result = await createCheckoutSession(supabase as never, {
      input: {
        email: "studio@example.com",
        shippingAddress: {
          name: "Test Buyer",
          line1: "1 Main St",
          city: "Austin",
          state: "TX",
          postal: "78701",
          country: "US",
        },
        lines: [
          {
            designId,
            quantity: 1,
            nfcEnabled: true,
            nfcUrl: "https://example.com/menu",
            shape: "contour",
            holePlacement: "top",
          },
        ],
      },
      user: { id: userId, email: "studio@example.com", role: "customer" },
      serviceClient: supabase as never,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.checkoutUrl).toContain("https://checkout.stripe.com/");
    expect(result.quoteTotalCents).toBe(1799);
    expect(sessionsCreate).toHaveBeenCalledOnce();
    expect(snapshots[0]?.size).toEqual({
      widthMm: 75,
      heightMm: 75,
      thicknessMm: 4,
    });
  });
});

