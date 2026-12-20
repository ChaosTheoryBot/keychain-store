/**
 * Phone logo upload must offer the system file/photo picker, not only the camera.
 * `capture` (or an accept value that skips files/photos) forces the camera on phones.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB_SRC = join(__dirname, "..");
const SCAN_ROOTS = [join(WEB_SRC, "components"), join(WEB_SRC, "app")];

function walkTsx(dir: string, files: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walkTsx(full, files);
      continue;
    }
    if (name.endsWith(".tsx") || name.endsWith(".ts") || name.endsWith(".jsx") || name.endsWith(".js")) {
      files.push(full);
    }
  }
  return files;
}

function fileInputBlocks(source: string): string[] {
  const blocks: string[] = [];
  const re = /<input\b[\s\S]*?>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    if (/\btype=["']file["']/.test(match[0])) blocks.push(match[0]);
  }
  return blocks;
}

describe("phone logo picker", () => {
  it("keeps storefront and studio file inputs from forcing the camera", () => {
    const files = SCAN_ROOTS.flatMap((root) => walkTsx(root));
    const inputs: { file: string; block: string }[] = [];

    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const block of fileInputBlocks(source)) {
        inputs.push({ file: relative(WEB_SRC, file), block });
      }
    }

    expect(inputs.length).toBeGreaterThan(0);

    for (const input of inputs) {
      expect(input.block, `${input.file} must not set capture`).not.toMatch(/\bcapture\b/);
      const accept = input.block.match(/\baccept=["']([^"']*)["']/)?.[1] ?? "";
      expect(
        accept,
        `${input.file} accept must not be camera-only`,
      ).not.toMatch(/^(camera|capture)$/i);
    }

    const studio = inputs.find((input) =>
      input.file.replaceAll("\\", "/").endsWith("components/studio/studio-client.tsx"),
    );
    expect(studio, "studio logo file input").toBeTruthy();
    expect(studio!.block).toMatch(/accept=["'][^"']*image\//);
    expect(studio!.block).not.toMatch(/\bcapture=/);
  });
});
