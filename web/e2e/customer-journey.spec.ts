import { expect, test } from "@playwright/test";
import { mockCustomerJourneyApis } from "./fixtures/api-mocks";

/**
 * Full UI journey with Stripe Checkout + OpenAI mocked in test fixtures only.
 * Webhook → job queue correctness is covered in vitest customer-journey.test.ts.
 */
test.describe("customer journey", () => {
  test("studio → configure → mocked checkout → order status (paid + job)", async ({
    page,
  }) => {
    const mocks = await mockCustomerJourneyApis(page);

    await page.goto("/studio");
    const generate = page.getByRole("button", {
      name: /Generate image|Generate/i,
      exact: false,
    });
    await expect(generate.first()).toBeVisible();

    await generate.first().click();
    await expect(page.getByText(/provider/i)).toBeVisible();
    await expect(page.getByText(/dev_only_mock/i)).toBeVisible();

    await page.getByRole("button", { name: /Approve image|Approve design/i }).click();
    await expect(
      page.getByRole("link", { name: /Adjust & checkout|Configure & checkout/i }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: /Adjust & checkout|Configure & checkout/i })
      .click();

    await expect(page).toHaveURL(new RegExp(`/configure\\?design=${mocks.designId}`));
    await expect(
      page.getByRole("heading", { name: /Simple keychain tweaks|Make it yours/i }),
    ).toBeVisible();
    await expect(page.getByText("$14.99").first()).toBeVisible();

    await page.locator('input[type="email"]').fill("e2e@example.com");
    await page.getByRole("button", { name: /Continue to Stripe Checkout/i }).click();

    await expect(page).toHaveURL(/\/checkout\/success/);
    await expect(page.getByRole("heading", { name: /Thanks — payment submitted/i })).toBeVisible();
    await expect(page.getByText(`Order ${mocks.orderId}`)).toBeVisible();

    await page.getByRole("link", { name: "View order status" }).click();
    await expect(page).toHaveURL(new RegExp(`/orders/${mocks.orderId}`));
    await expect(page.getByText(/Paid|Order status/i).first()).toBeVisible();
    await expect(page.getByText(/e2e@example.com|\$14\.99/i).first()).toBeVisible();
  });
});
