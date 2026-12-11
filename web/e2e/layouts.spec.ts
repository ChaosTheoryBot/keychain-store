import { expect, test } from "@playwright/test";

test.describe("responsive storefront layouts", () => {
  test("homepage hero renders brand and CTAs", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Your Ideas. Made Real." })).toBeVisible();
    await expect(page.getByText("Custom Keyworks").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Create Your Keychain" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "How It Works" }).first()).toBeVisible();
  });

  test("studio page loads design controls", async ({ page }) => {
    await page.goto("/studio");
    await expect(page.getByRole("button", { name: "Generate", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Create your keychain" })).toBeVisible();
  });

  test("configure page loads customization form", async ({ page }) => {
    await page.goto("/configure");
    await expect(page.getByRole("heading", { name: "Make it yours" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue to Stripe Checkout/i })).toBeVisible();
  });

  test("admin is not publicly accessible without owner session", async ({ page }) => {
    await page.goto("/admin");
    // Without Supabase, admin layout redirects to login.
    await expect(page).toHaveURL(/login|account|auth/i);
  });
});
