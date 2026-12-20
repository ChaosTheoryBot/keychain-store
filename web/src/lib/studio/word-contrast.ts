/**
 * When logo lettering would push a design past 4 colors, pick a store color
 * already used by the graphic or background that gives the words the highest contrast.
 */

import OpenAI from "openai";
import { colorDistance, hexToRgb, luminance } from "@/lib/image-pipeline/color";
import { getOpenAIApiKey } from "@/lib/ai/provider";
import {
  snapHexToInventory,
  type FilamentPaletteEntry,
} from "@/config/filament-inventory";
import { storeColorName } from "@/lib/studio/logo-colors";

export type WordContrastChoice = {
  hex: string;
  name: string;
  source: "model" | "contrast";
};

function contrastAgainst(hex: string, backgroundHex: string): number {
  const a = luminance(hexToRgb(hex));
  const b = luminance(hexToRgb(backgroundHex));
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickHighestContrastColor(
  candidates: readonly string[],
  backgroundHex: string,
): string {
  const unique = [...new Set(candidates.map((hex) => hex.trim().toUpperCase()))];
  let best = unique[0] ?? backgroundHex;
  let bestScore = -1;
  for (const hex of unique) {
    if (hex === backgroundHex.trim().toUpperCase() && unique.length > 1) continue;
    const score = contrastAgainst(hex, backgroundHex);
    if (score > bestScore) {
      best = hex;
      bestScore = score;
    }
  }
  return best;
}

export function nearestCandidateColor(
  targetHex: string,
  candidates: readonly string[],
): string {
  const target = hexToRgb(targetHex);
  let best = candidates[0] ?? targetHex;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const hex of candidates) {
    const dist = colorDistance(target, hexToRgb(hex));
    if (dist < bestDist) {
      best = hex;
      bestDist = dist;
    }
  }
  return best.toUpperCase();
}

function parseChosenHex(
  raw: string,
  inventory: readonly FilamentPaletteEntry[],
): string | null {
  const match = raw.toUpperCase().match(/#[0-9A-F]{6}/);
  if (match?.[0]) return snapHexToInventory(match[0], inventory);
  const named = inventory.find((entry) => {
    const name = (entry.name ?? entry.colorName ?? "").trim().toLowerCase();
    return name.length > 0 && raw.toLowerCase().includes(name);
  });
  if (!named) return null;
  return snapHexToInventory(named.hex ?? named.colorHex ?? "", inventory);
}

export async function chooseLogoWordColor(input: {
  backgroundHex: string;
  backgroundName: string;
  graphicHexes: readonly string[];
  graphicSourceHexes?: readonly string[];
  currentWordHex: string;
  inventory: readonly FilamentPaletteEntry[];
  logoPng?: Uint8Array | null;
}): Promise<WordContrastChoice> {
  const candidates = [
    ...new Set(
      [input.backgroundHex, ...input.graphicHexes].map((hex) =>
        snapHexToInventory(hex, input.inventory),
      ),
    ),
  ];
  const fallbackHex = pickHighestContrastColor(candidates, input.backgroundHex);
  const fallback: WordContrastChoice = {
    hex: fallbackHex,
    name: storeColorName(fallbackHex, input.inventory),
    source: "contrast",
  };

  const apiKey = getOpenAIApiKey();
  if (!apiKey || candidates.length === 0) return fallback;

  const candidateList = candidates
    .map((hex) => `${storeColorName(hex, input.inventory)} ${hex}`)
    .join(", ");
  const storeList = input.inventory
    .map((entry) => {
      const hex = (entry.hex ?? entry.colorHex ?? "").toUpperCase();
      const name = entry.name ?? entry.colorName ?? hex;
      return `${name} ${hex}`;
    })
    .join(", ");

  try {
    const client = new OpenAI({ apiKey });
    const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [
      {
        type: "text",
        text: [
          `The keychain background is ${input.backgroundName} ${input.backgroundHex}.`,
          `The logo words are currently ${storeColorName(input.currentWordHex, input.inventory)} ${input.currentWordHex}.`,
          "Keeping that word color would use more than 4 colors.",
          `The graphic and background currently use: ${candidateList}.`,
          `Store colors: ${storeList}.`,
          "Look at the logo. Choose which color already used in the graphic or background gives the words the highest contrast.",
          "Reply with JSON only: {\"hex\":\"#RRGGBB\",\"name\":\"Color\"}.",
        ].join(" "),
      },
    ];
    if (input.logoPng?.length) {
      content.push({
        type: "image_url",
        image_url: {
          url: `data:image/png;base64,${Buffer.from(input.logoPng).toString("base64")}`,
          detail: "low",
        },
      });
    }
    const completion = await client.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0,
      max_tokens: 80,
      messages: [
        {
          role: "system",
          content:
            "Choose the store color that gives logo words the highest contrast. Reply with JSON only.",
        },
        { role: "user", content },
      ],
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const chosen = parseChosenHex(raw, input.inventory);
    if (!chosen) return fallback;
    const candidateSet = new Set(candidates);
    const closeToGraphic = (input.graphicSourceHexes ?? input.graphicHexes).some(
      (hex) => colorDistance(hexToRgb(hex), hexToRgb(chosen)) <= 100,
    );
    if (!candidateSet.has(chosen) && !closeToGraphic) return fallback;
    return {
      hex: chosen,
      name: storeColorName(chosen, input.inventory),
      source: "model",
    };
  } catch {
    return fallback;
  }
}
