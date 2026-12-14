import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("serverActions.allowedOrigins", () => {
  it("allows only this app's Cursor Apps host (no wildcard)", () => {
    const origins =
      nextConfig.experimental?.serverActions?.allowedOrigins ?? [];
    expect(origins).toContain("custom-keyworks.apps.grok.bot");
    expect(origins).not.toContain("*.apps.grok.bot");
  });
});
