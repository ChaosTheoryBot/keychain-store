import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = path.resolve(__dirname, "../..");

function read(rel: string) {
  return readFileSync(path.join(webRoot, rel), "utf8");
}

/** Brand line in homepage-hero-banner.png starts about 4.6% from the top. */
const BRAND_LINE_TOP_PERCENT = 4.6;

function topFadeOpaqueStop(css: string): number {
  const imageBlock = css.match(/\.hero-banner-image\s*\{[\s\S]*?\n\}/);
  expect(imageBlock).toBeTruthy();
  const vertical = imageBlock![0].match(
    /linear-gradient\(\s*to bottom,([\s\S]*?)\n\s*\)/,
  );
  expect(vertical).toBeTruthy();
  const opaque = vertical![1].match(/#000\s+([\d.]+)%/);
  expect(opaque).toBeTruthy();
  return Number(opaque![1]);
}

describe("homepage banner brand contrast", () => {
  it("finishes the top edge fade before the CUSTOM KEYWORKS line", () => {
    const css = read("src/app/globals.css");
    const opaqueAt = topFadeOpaqueStop(css);
    expect(opaqueAt).toBeLessThan(BRAND_LINE_TOP_PERCENT);
    expect(css).toContain("#000 80%");
    expect(css).toContain("#000 16%");
  });
});
