import { describe, expect, it } from "vitest";
import { requireAdminApi } from "@/lib/admin/authz";
import {
  FAKE_SHIPPING_ADDRESSES,
  isTestOrderRow,
  linesForPreset,
  TEST_ORDER_EMAIL,
  TEST_ORDER_MARKER,
  TEST_ORDER_PRESETS,
} from "@/lib/admin/test-orders";
import type { SessionUser } from "@/lib/auth/guards";
import { CUSTOM_QUOTE_MIN_QTY } from "@/config/pricing-2d";

const owner: SessionUser = {
  id: "owner-1",
  email: "owner@example.com",
  role: "owner",
};

const customer: SessionUser = {
  id: "user-1",
  email: "c@example.com",
  role: "customer",
};

describe("test order authz", () => {
  it("requires owner for the admin test-order API", () => {
    expect(requireAdminApi(null).ok).toBe(false);
    expect(requireAdminApi(customer).ok).toBe(false);
    expect(requireAdminApi(owner).ok).toBe(true);
  });
});

describe("test order presets", () => {
  it("covers single, multi, NFC, tiers, and quote-style", () => {
    expect(TEST_ORDER_PRESETS).toContain("single_item");
    expect(TEST_ORDER_PRESETS).toContain("multi_item");
    expect(TEST_ORDER_PRESETS).toContain("nfc_with_url");
    expect(TEST_ORDER_PRESETS).toContain("quote_style");

    expect(linesForPreset("single_item")).toHaveLength(1);
    expect(linesForPreset("multi_item").length).toBeGreaterThan(1);

    const nfc = linesForPreset("nfc_with_url")[0]!;
    expect(nfc.nfcEnabled).toBe(true);
    expect(nfc.nfcUrl).toMatch(/^https:\/\//);

    const quote = linesForPreset("quote_style")[0]!;
    expect(quote.quantity).toBeGreaterThanOrEqual(CUSTOM_QUOTE_MIN_QTY);
  });

  it("uses fake shipping addresses and a non-deliverable email", () => {
    expect(FAKE_SHIPPING_ADDRESSES.length).toBeGreaterThanOrEqual(2);
    expect(TEST_ORDER_EMAIL).toMatch(/invalid/);
    expect(TEST_ORDER_MARKER).toBe("[TEST ORDER]");
  });

  it("detects test orders from is_test or notes marker", () => {
    expect(isTestOrderRow({ is_test: true, notes: null })).toBe(true);
    expect(
      isTestOrderRow({ is_test: false, notes: `${TEST_ORDER_MARKER} · preset` }),
    ).toBe(true);
    expect(isTestOrderRow({ is_test: false, notes: "real order" })).toBe(false);
  });
});
