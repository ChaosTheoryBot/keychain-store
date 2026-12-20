/**
 * Customer studio prompt composition.
 * First choice is the design prompt; optional follow-up changes are appended.
 */
export function composeCustomerPrompt(
  prompt: string,
  changes?: string | null,
): string {
  const base = prompt.trim();
  const extra = changes?.trim() ?? "";
  if (!extra) return base;
  return `${base}\n\nChanges: ${extra}`;
}

export function promptMeetsMinimum(prompt: string): boolean {
  return prompt.trim().length >= 3;
}
