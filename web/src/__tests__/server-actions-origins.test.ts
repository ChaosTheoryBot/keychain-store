import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("serverActions.allowedOrigins", () => {
  it("allows the Cursor Apps public host so Sign up works behind the proxy", () => {
    const origins =
      nextConfig.experimental?.serverActions?.allowedOrigins ?? [];
    expect(origins).toContain("custom-keyworks.apps.grok.bot");
    expect(origins).toContain("*.apps.grok.bot");
  });
});
