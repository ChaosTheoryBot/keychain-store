import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = path.resolve(__dirname, "../..");

function read(rel: string) {
  return readFileSync(path.join(webRoot, rel), "utf8");
}

describe("shipping label contrast", () => {
  it("keeps dark ink on the white label card, including print", () => {
    const component = read("src/components/admin/shipping-labels-print.tsx");
    const css = read("src/app/globals.css");

    expect(component).toContain("shipping-label-card");
    expect(component).toContain("shipping-label-address");
    expect(component).not.toMatch(
      /article[\s\S]*text-charcoal[\s\S]*text-soft-gray[\s\S]*text-muted/,
    );

    expect(component).toContain("shipping-labels-print");
    expect(css).toContain(".shipping-label-card");
    expect(css).toContain("color: #111827");
    expect(css).toContain("@media print");
    expect(css).toContain(".shipping-label-card *");
    expect(css).toContain("body:has(.shipping-labels-print) header");
    expect(css).toContain("body:has(.shipping-labels-print) footer");
    expect(css).toContain(".admin-chrome");
  });
});
