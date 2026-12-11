#!/usr/bin/env node
/**
 * Summarize Next.js client bundle sizes after `next build`.
 * Used for Phase 6 performance checks — not a deploy step.
 */
import { readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const NEXT_STATIC = join(ROOT, ".next", "static");

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push({ path: full, size: st.size });
  }
  return out;
}

function mb(n) {
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}

function kb(n) {
  return `${(n / 1024).toFixed(1)} KiB`;
}

const files = walk(NEXT_STATIC);
if (files.length === 0) {
  console.error("No .next/static output. Run `npm run build` first.");
  process.exit(1);
}

const js = files.filter((f) => f.path.endsWith(".js"));
const css = files.filter((f) => f.path.endsWith(".css"));
const totalJs = js.reduce((a, f) => a + f.size, 0);
const totalCss = css.reduce((a, f) => a + f.size, 0);

const largest = [...js].sort((a, b) => b.size - a.size).slice(0, 15);
const threeRelated = js.filter((f) =>
  /three|fiber|drei|r3f|keychain-preview|preview/i.test(f.path),
);

console.log("=== Bundle size report (Phase 6) ===");
console.log(`JS chunks: ${js.length} · ${mb(totalJs)}`);
console.log(`CSS files: ${css.length} · ${kb(totalCss)}`);
console.log("");
console.log("Largest JS chunks:");
for (const f of largest) {
  console.log(`  ${kb(f.size).padStart(10)}  ${f.path.replace(ROOT + "/", "")}`);
}
console.log("");
if (threeRelated.length) {
  console.log("Three.js / preview-related chunks (should be lazy-split):");
  for (const f of threeRelated) {
    console.log(`  ${kb(f.size).padStart(10)}  ${f.path.replace(ROOT + "/", "")}`);
  }
} else {
  console.log(
    "No obvious three/preview chunk names in hashed output (check dynamic() still applied).",
  );
}
