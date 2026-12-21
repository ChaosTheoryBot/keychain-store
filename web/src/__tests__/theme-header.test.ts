import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_BOOTSTRAP, THEME_STORAGE_KEY } from "@/lib/theme";
import { brand } from "@/config/brand";

const webRoot = path.resolve(__dirname, "../..");

function read(rel: string) {
  return readFileSync(path.join(webRoot, rel), "utf8");
}

describe("phone header and theme", () => {
  it("shows only the logo graphic in the phone header", () => {
    const header = read("src/components/layout/site-header.tsx");
    const logo = read("src/components/brand/brand-logo.tsx");
    expect(header).toContain("markOnMobile");
    expect(logo).toContain("sm:hidden");
    expect(logo).toContain("brand.logo.mark");
    expect(brand.logo.mark).toBe("/brand/custom-keyworks-mark.png");
    expect(brand.logo.header).toBe("/brand/custom-keyworks-logo-header-v2.png");
  });

  it("defaults to dark mode and remembers a light or dark choice", () => {
    const css = read("src/app/globals.css");
    const layout = read("src/app/layout.tsx");
    const toggle = read("src/components/theme/theme-toggle.tsx");
    const settings = read("src/components/layout/site-settings.tsx");
    const header = read("src/components/layout/site-header.tsx");
    expect(css).toContain("html.dark");
    expect(css).toContain("html.light");
    expect(css).toContain("--background: #f6f8fb");
    expect(css).toContain("--background: #0c1017");
    expect(css).toContain("color-scheme: dark");
    expect(layout).toContain("THEME_BOOTSTRAP");
    expect(THEME_STORAGE_KEY).toBe("ck_theme");
    expect(THEME_BOOTSTRAP).toContain('s==="light"');
    expect(THEME_BOOTSTRAP).not.toContain("prefers-color-scheme");
    expect(toggle).toContain("Light");
    expect(toggle).toContain("Dark");
    expect(toggle).toContain("localStorage.setItem");
    expect(header).toContain("SiteSettings");
    expect(header).not.toContain("ThemeToggle");
    expect(header).not.toContain("Sign in");
    expect(header).not.toContain(">Account<");
    expect(settings).toContain("Account");
    expect(settings).toContain("Sign in");
    expect(settings).toContain('aria-label="Settings"');
  });

  it("uses the same signed-in session in the header as studio", () => {
    const layout = read("src/app/layout.tsx");
    const studio = read("src/app/(protected)/studio/page.tsx");
    expect(layout).toContain("resolveStudioSession");
    expect(studio).toContain("resolveStudioSession");
    expect(studio).toContain("guardStudio");
  });
});
