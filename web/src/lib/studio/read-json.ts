/**
 * Parse a studio API response without throwing when the Worker returns
 * HTML/text (timeouts, 503 memory limits, gateway errors).
 */
export async function readStudioJson(
  res: Response,
): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {
      error:
        res.status === 503
          ? "Generation ran out of server memory. Try a shorter prompt, then generate again."
          : `Generation failed (${res.status}). Try again.`,
    };
  }
}
