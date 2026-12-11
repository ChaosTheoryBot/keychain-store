import type { Page } from "@playwright/test";
import { DEFAULT_PRODUCT_ID } from "../../src/config/product";

/**
 * Stripe + OpenAI / backend mocks used only by Playwright tests.
 * Production app code does not include these stubs.
 */
export async function mockCustomerJourneyApis(page: Page) {
  const orderId = "aaaaaaaa-bbbb-4ccc-8ddd-111111111111";
  const publicToken = "e2e_public_token_mock";
  const sessionId = "cs_test_e2e_mock";
  const designId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  await page.route("**/api/studio/generate", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        designId,
        generationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        assetId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        provider: "dev_only_mock",
        warnings: [],
        colors: [
          { hex: "#F5F5F0", filamentId: "fil-white", filamentName: "White" },
          { hex: "#1B2A4A", filamentId: "fil-navy", filamentName: "Navy" },
        ],
        previewUrl: null,
        maxColors: 4,
      }),
    });
  });

  await page.route("**/api/studio/approve", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, designId }),
    });
  });

  await page.route("**/api/pricing/quote", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        quote: {
          tierName: "Single",
          quantity: 1,
          unitPriceCents: 1499,
          nfcSurchargeCents: 0,
          complexitySurchargeCents: 0,
          lineSubtotalCents: 1499,
          discountCents: 0,
          totalCents: 1499,
        },
        display: {
          unit: "$14.99",
          total: "$14.99",
          nfc: "$0.00",
          complexity: "$0.00",
          discount: "$0.00",
        },
      }),
    });
  });

  await page.route("**/api/checkout/guest-token", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        guestToken: "e2e.guest.token",
        expiresAtMs: Date.now() + 60_000,
        mode: "guest",
      }),
    });
  });

  await page.route("**/api/checkout/session", async (route) => {
    const origin = new URL(route.request().url()).origin;
    // Stripe Checkout itself is mocked: return success URL instead of stripe.com.
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        orderId,
        publicToken,
        sessionId,
        checkoutUrl: `${origin}/checkout/success?order_id=${orderId}&token=${publicToken}&session_id=${sessionId}`,
        quoteTotalCents: 1499,
      }),
    });
  });

  await page.route(`**/api/orders/${orderId}*`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        order: {
          id: orderId,
          email: "e2e@example.com",
          status: "paid",
          currency: "usd",
          subtotal_cents: 1499,
          shipping_cents: 0,
          tax_cents: 0,
          total_cents: 1499,
          shipping_address: {},
          notes: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        items: [
          {
            id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
            quantity: 1,
            unit_price_cents: 1499,
            product_id: DEFAULT_PRODUCT_ID,
            configuration_snapshot: {
              shape: "rounded_rect",
              designId,
            },
          },
        ],
        payments: [
          {
            id: "pay_mock",
            status: "succeeded",
            amount_cents: 1499,
          },
        ],
        shipping: [],
        access: "guest_token",
        // Journey assertion aid: manufacturing job queued after webhook (mocked state).
        manufacturing_jobs: [{ id: "job_mock", status: "queued" }],
      }),
    });
  });

  return { orderId, publicToken, sessionId, designId };
}
