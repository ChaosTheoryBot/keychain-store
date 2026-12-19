/** Prompts for AI Contour mask generation + vision approval. */

export function contourMaskPrompt(loopSide: string): string {
  return [
    "Create a SOLID WHITE die-cut keychain PLATE MASK from this logo.",
    "Requirements:",
    "- Output a single opaque pure-white (#FFFFFF) filled silhouette only — no logo artwork, no colors, no text, no shadows.",
    "- The silhouette must tightly hug the logo with a UNIFORM margin on every side (left, right, top, and bottom insets must match).",
    "- No side may be tighter than the others. Do not crop, clip, or flush-cut any letter, icon, or underline.",
    "- Leave equal plate material beyond the outermost artwork pixels on all four sides — including the right edge of trailing text.",
    "- Keep straight edges of the logo as straight parallel offsets; use only small uniform rounded corners.",
    "- Bridge shallow concave notches and letter openings (e.g. the mouth of a G, C, or U) with a SINGLE STRAIGHT outer edge across the gap — do not dip the plate into the opening.",
    "- Do NOT fill deep intentional separations (large gaps between a separate icon and text, or deep C bowls) into a blob — only shallow openings that would otherwise dent a otherwise-straight side.",
    "- Do NOT blob or bridge distant parts more than needed to keep one solid plate.",
    "- Fully transparent background outside the plate (PNG alpha).",
    `- Do NOT draw a hanging loop yet (loop side will be ${loopSide}; we add it later).`,
    "- Do not crop or omit any part of the logo silhouette.",
  ].join("\n");
}

export function contourVisionSystemPrompt(): string {
  return [
    "You are a quality inspector for 2D die-cut keychain Contour plates.",
    "Reply with JSON only matching:",
    '{"approved":boolean,"score":number,"issues":string[]}',
    "score is 0-100. approved=true only if the plate is manufacturing-ready.",
  ].join(" ");
}

export function contourVisionUserPrompt(opts: {
  loopSide: string;
  attempt: number;
  priorIssues?: string[];
}): string {
  const prior =
    opts.priorIssues && opts.priorIssues.length
      ? `Prior attempt issues to fix: ${opts.priorIssues.join("; ")}.`
      : "";
  return [
    `Inspect Contour attempt ${opts.attempt} (loop on ${opts.loopSide}).`,
    "Rubric:",
    "- UNIFORM margin around the whole design on every side. Left, right, top, and bottom insets from artwork to plate edge must match.",
    "- Reject if any side is tighter than the others, or if artwork (letters, icon, underline) is clipped or flush with the plate edge.",
    "- Straight logo sides remain straight on the plate outline.",
    "- Shallow concave notches / letter openings (G/C/U mouths) MUST be bridged with a straight outer segment — reject plates that dent into those openings.",
    "- Deep intentional separations (icon vs text) may stay open; do not require a full convex blob.",
    "- Smooth continuous outline; no pixel stairs or wobble.",
    "- Logo fully visible and unaltered (not clipped).",
    `- Integrated hanging loop on the ${opts.loopSide} with a clear hole.`,
    "- Single connected plate; nothing floating.",
    prior,
    "Return JSON {approved, score, issues}.",
  ]
    .filter(Boolean)
    .join("\n");
}
