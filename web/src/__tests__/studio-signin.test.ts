import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireStudioUser } from "@/lib/studio/authz";

const SRC = join(__dirname, "..");

describe("studio sign-in gate", () => {
  it("sends signed-out studio visitors to login and back to the studio", () => {
    const page = readFileSync(
      join(SRC, "app/(protected)/studio/page.tsx"),
      "utf8",
    );
    expect(page).toMatch(/guardStudio/);
    expect(page).toMatch(/redirect\(guard\.redirectTo\)/);
    expect(page).not.toMatch(/signedIn=\{Boolean\(user\)\}/);
  });

  it("keeps generate and save APIs closed to signed-out visitors", () => {
    const denied = requireStudioUser(null);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.status).toBe(401);

    for (const route of [
      "app/api/studio/generate/route.ts",
      "app/api/studio/approve/route.ts",
      "app/api/studio/upload/route.ts",
      "app/api/studio/designs/route.ts",
      "app/api/studio/designs/[id]/route.ts",
      "app/api/studio/confirm-order-hook/route.ts",
      "app/api/studio/mask/route.ts",
      "app/api/studio/contour/route.ts",
    ]) {
      const source = readFileSync(join(SRC, route), "utf8");
      expect(source, route).toMatch(/requireStudioUser/);
    }
  });
});
