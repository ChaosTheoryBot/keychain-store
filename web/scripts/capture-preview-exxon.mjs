import { chromium } from "playwright";
import { join } from "node:path";

const MEDIA = "/cursor/stores/bc-155ceb53-4871-4dac-814a-c5f4d23ca534/media";
const url = process.env.PREVIEW_URL || "http://127.0.0.1:3000/dev/preview-exxon";

const browser = await chromium.launch({
  executablePath: "/usr/local/bin/google-chrome",
  headless: true,
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 900, height: 1100 } });
page.on("console", (msg) => console.log("console", msg.type(), msg.text()));
page.on("pageerror", (err) => console.log("pageerror", err.message));
await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
// Wait for canvas (WebGL preview) to appear
await page.waitForSelector("canvas", { timeout: 30000 });
await page.waitForTimeout(2500);
const out = join(MEDIA, "exxon-branch-app-preview.png");
await page.screenshot({ path: out, type: "png", fullPage: false });
console.log("wrote", out);
// Also crop-ish: screenshot the preview card area
const canvas = page.locator("canvas").first();
const box = await canvas.boundingBox();
if (box) {
  const close = join(MEDIA, "exxon-branch-app-preview-canvas.png");
  await page.screenshot({
    path: close,
    type: "png",
    clip: {
      x: Math.max(0, box.x - 20),
      y: Math.max(0, box.y - 40),
      width: Math.min(box.width + 40, 860),
      height: Math.min(box.height + 60, 900),
    },
  });
  console.log("wrote", close);
}
await browser.close();
