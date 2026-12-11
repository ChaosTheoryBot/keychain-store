/**
 * Same-origin relative path helper for post-login redirects.
 * Rejects protocol-relative URLs, absolute URLs, backslashes, and traversal.
 */

const DEFAULT_NEXT = "/account";

function looksUnsafe(path: string): boolean {
  if (!path.startsWith("/")) return true;
  // Protocol-relative: //evil.com or ///evil.com
  if (path.startsWith("//")) return true;
  if (path.includes("\\")) return true;
  if (path.includes("://")) return true;
  // Encoded slash / backslash tricks after decode
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return true;
  }
  if (decoded.startsWith("//") || decoded.includes("\\") || decoded.includes("://")) {
    return true;
  }
  // Path traversal segments
  const pathOnly = decoded.split(/[?#]/, 1)[0] ?? decoded;
  const segments = pathOnly.split("/");
  if (segments.some((s) => s === "..")) return true;
  return false;
}

/**
 * Returns a safe same-origin relative path, or the fallback.
 */
export function safeRelativePath(
  next: string | null | undefined,
  fallback: string = DEFAULT_NEXT,
): string {
  if (!next || typeof next !== "string") return fallback;
  const trimmed = next.trim();
  if (!trimmed) return fallback;
  if (looksUnsafe(trimmed)) return fallback;
  return trimmed;
}
