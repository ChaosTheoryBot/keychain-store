/**
 * Preview launch security regressions (publish review):
 * image decode limits, open redirect, guest design ownership,
 * studio design write authz, authenticated/guest checkout gating.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PNG } from "pngjs";
import { studioConfig } from "@/config/studio";
import {
  decodeAndValidateUpload,
  readImageHeaderDimensions,
} from "@/lib/uploads/decode";
import { sniffMimeType, validateUploadBasics } from "@/lib/uploads/validate";
import { safeRelativePath } from "@/lib/auth/redirect";
import {
  canAttachDesignToCheckout,
  ignoreClientPriceFields,
} from "@/lib/checkout/design-access";
import { assertOwnsResource, requireOwnedDesign } from "@/lib/studio/authz";
import {
  issueGuestCheckoutToken,
  verifyGuestCheckoutToken,
  __resetGuestTokenSecretsForTests,
} from "@/lib/checkout/guest-token";
import {
  evaluateCheckoutRateLimit,
  recordCheckoutAttempt,
  __resetCheckoutRateLimitForTests,
} from "@/lib/checkout/rate-limit";
import type { SessionUser } from "@/lib/auth/guards";

function makePng(width: number, height: number): Uint8Array {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    png.data[i * 4] = 15;
    png.data[i * 4 + 1] = 118;
    png.data[i * 4 + 2] = 110;
    png.data[i * 4 + 3] = 255;
  }
  return new Uint8Array(PNG.sync.write(png));
}

/** Craft a PNG IHDR claiming huge dimensions without allocating that many pixels. */
function pngWithDeclaredDimensions(width: number, height: number): Uint8Array {
  // Minimal valid PNG: signature + IHDR + IEND (no IDAT — decode would fail,
  // but header read must reject oversized claims first).
  const signature = Uint8Array.of(
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  );
  const ihdrData = new Uint8Array(13);
  const view = new DataView(ihdrData.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type RGB
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;
  const type = Uint8Array.of(0x49, 0x48, 0x44, 0x52);
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, 13);
  // CRC ignored by header reader
  const crc = new Uint8Array(4);
  const iend = Uint8Array.of(
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  );
  const out = new Uint8Array(
    signature.length + 4 + 4 + 13 + 4 + iend.length,
  );
  let o = 0;
  out.set(signature, o);
  o += signature.length;
  out.set(len, o);
  o += 4;
  out.set(type, o);
  o += 4;
  out.set(ihdrData, o);
  o += 13;
  out.set(crc, o);
  o += 4;
  out.set(iend, o);
  return out;
}

describe("safe image upload decode", () => {
  it("reads PNG dimensions from headers without full decode", () => {
    const bytes = makePng(128, 64);
    const header = readImageHeaderDimensions(bytes, "image/png");
    expect(header).toEqual({ width: 128, height: 64 });
  });

  it("rejects oversized declared PNG dimensions before full decode", async () => {
    const bomb = pngWithDeclaredDimensions(20000, 20000);
    expect(bomb.byteLength).toBeLessThan(studioConfig.uploads.maxBytes);
    const header = readImageHeaderDimensions(bomb, "image/png");
    expect(header).not.toBeNull();
    expect(header!.width * header!.height).toBeGreaterThan(
      studioConfig.uploads.maxPixels,
    );

    const result = await decodeAndValidateUpload(bomb, {
      filename: "bomb.png",
      declaredMime: "image/png",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(["dimensions", "too_many_pixels"]).toContain(result.code);
    }
  });

  it("does not trust declared mime over conflicting magic bytes", () => {
    const png = makePng(32, 32);
    // Magic is PNG; declared JPEG must not win.
    expect(sniffMimeType(png, "photo.jpg", "image/jpeg")).toBe("image/png");
    const basics = validateUploadBasics(png, {
      filename: "photo.jpg",
      declaredMime: "image/jpeg",
    });
    expect(basics.ok).toBe(true);
    if (basics.ok) expect(basics.mimeType).toBe("image/png");
  });

  it("rejects non-image bytes even with friendly declared mime", () => {
    const bytes = new TextEncoder().encode("%PDF-1.4 not an image");
    const basics = validateUploadBasics(bytes, {
      filename: "x.png",
      declaredMime: "image/png",
    });
    expect(basics.ok).toBe(false);
    if (!basics.ok) expect(basics.code).toBe("unsupported_type");
  });
});

describe("open redirect after login", () => {
  it("allows same-origin relative paths only", () => {
    expect(safeRelativePath("/account")).toBe("/account");
    expect(safeRelativePath("/studio?tab=1")).toBe("/studio?tab=1");
    expect(safeRelativePath("/orders/abc#status")).toBe("/orders/abc#status");
  });

  it("rejects protocol-relative and absolute URLs", () => {
    expect(safeRelativePath("//evil.com")).toBe("/account");
    expect(safeRelativePath("//evil.com/phish")).toBe("/account");
    expect(safeRelativePath("https://evil.com")).toBe("/account");
    expect(safeRelativePath("http://evil.com")).toBe("/account");
    expect(safeRelativePath("///evil.com")).toBe("/account");
  });

  it("rejects backslash and encoded open-redirect tricks", () => {
    expect(safeRelativePath("/\\evil.com")).toBe("/account");
    expect(safeRelativePath("/%2f%2fevil.com")).toBe("/account");
    expect(safeRelativePath("/%5cevil.com")).toBe("/account");
    expect(safeRelativePath("/account/../../evil")).toBe("/account");
  });

  it("rejects empty and non-path values", () => {
    expect(safeRelativePath("")).toBe("/account");
    expect(safeRelativePath(null)).toBe("/account");
    expect(safeRelativePath("account")).toBe("/account");
    expect(safeRelativePath("javascript:alert(1)")).toBe("/account");
  });
});

describe("guest checkout design ownership", () => {
  const owner: SessionUser = {
    id: "user-owner",
    email: "a@example.com",
    role: "customer",
  };

  it("blocks guests from attaching any design id", () => {
    const denied = canAttachDesignToCheckout({
      designId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      user: null,
      designOwnerId: "user-owner",
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.status).toBe(401);
      expect(denied.code).toBe("design_auth_required");
    }
  });

  it("blocks authenticated users from another user's design", () => {
    const denied = canAttachDesignToCheckout({
      designId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      user: owner,
      designOwnerId: "someone-else",
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.status).toBe(404);
      expect(denied.code).toBe("design_not_found");
    }
  });

  it("allows owner of the design, and allows null design for guests", () => {
    expect(
      canAttachDesignToCheckout({
        designId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        user: owner,
        designOwnerId: "user-owner",
      }).ok,
    ).toBe(true);
    expect(
      canAttachDesignToCheckout({
        designId: null,
        user: null,
        designOwnerId: null,
      }).ok,
    ).toBe(true);
  });
});

describe("studio design write authorization", () => {
  const customer: SessionUser = {
    id: "user-1",
    email: "a@example.com",
    role: "customer",
  };

  it("requireOwnedDesign fails closed when row missing or foreign", () => {
    expect(
      requireOwnedDesign(customer, null).ok,
    ).toBe(false);
    expect(
      requireOwnedDesign(customer, {
        id: "d1",
        user_id: "other",
      }).ok,
    ).toBe(false);
  });

  it("requireOwnedDesign allows owner match", () => {
    const ok = requireOwnedDesign(customer, {
      id: "d1",
      user_id: "user-1",
    });
    expect(ok.ok).toBe(true);
    expect(assertOwnsResource(customer, "user-1")).toBe(true);
  });
});

describe("checkout session auth + rate limit + price trust", () => {
  const env = { ...process.env };

  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllEnvs();
    __resetGuestTokenSecretsForTests();
    __resetCheckoutRateLimitForTests();
  });

  it("issues and verifies signed guest tokens; rejects tampered/expired", () => {
    vi.stubEnv("CHECKOUT_GUEST_SECRET", "test-guest-secret-not-real");
    const token = issueGuestCheckoutToken({
      email: "guest@example.com",
      nowMs: 1_000_000,
      ttlMs: 60_000,
    });
    expect(token.ok).toBe(true);
    if (!token.ok) return;

    const good = verifyGuestCheckoutToken(token.token, {
      email: "guest@example.com",
      nowMs: 1_030_000,
    });
    expect(good.ok).toBe(true);

    const wrongEmail = verifyGuestCheckoutToken(token.token, {
      email: "other@example.com",
      nowMs: 1_030_000,
    });
    expect(wrongEmail.ok).toBe(false);

    const expired = verifyGuestCheckoutToken(token.token, {
      email: "guest@example.com",
      nowMs: 1_100_000,
    });
    expect(expired.ok).toBe(false);

    const tampered = token.token.replace(/\.[^.]+$/, ".deadbeef");
    expect(
      verifyGuestCheckoutToken(tampered, {
        email: "guest@example.com",
        nowMs: 1_030_000,
      }).ok,
    ).toBe(false);
  });

  it("rate-limits anonymous checkout attempts", () => {
    const key = "ip:127.0.0.1";
    for (let i = 0; i < 5; i++) {
      expect(evaluateCheckoutRateLimit(key, 1_000_000).allowed).toBe(true);
      recordCheckoutAttempt(key, 1_000_000);
    }
    const blocked = evaluateCheckoutRateLimit(key, 1_000_000);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.code).toBe("rate_limited");
  });

  it("strips client-supplied price and product money fields", () => {
    const cleaned = ignoreClientPriceFields({
      productId: "11111111-1111-1111-1111-111111111111",
      unitPriceCents: 1,
      totalCents: 1,
      basePriceCents: 1,
      price: 0.01,
      quantity: 2,
      font: "Outfit",
      palette: [{ hex: "#FFFFFF" }],
      size: { widthMm: 40, heightMm: 40, thicknessMm: 3 },
      shape: "rounded_rect",
      holePlacement: "top_center",
      nfc: { enabled: false, mountType: "none" },
    });
    expect(cleaned).not.toHaveProperty("unitPriceCents");
    expect(cleaned).not.toHaveProperty("totalCents");
    expect(cleaned).not.toHaveProperty("basePriceCents");
    expect(cleaned).not.toHaveProperty("price");
    expect(cleaned).toMatchObject({
      productId: "11111111-1111-1111-1111-111111111111",
      quantity: 2,
    });
  });
});
