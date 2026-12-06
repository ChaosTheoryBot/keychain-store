import { createHash } from "node:crypto";

/**
 * Stable hash for duplicate-request prevention.
 * Same user + prompt + style + source checksum → same hash.
 */
export function computeRequestHash(input: {
  userId: string;
  prompt: string;
  style: string;
  sourceChecksum?: string | null;
  maxColors?: number;
}): string {
  const payload = [
    input.userId,
    input.prompt.trim().toLowerCase(),
    input.style.trim().toLowerCase(),
    input.sourceChecksum ?? "",
    String(input.maxColors ?? ""),
  ].join("|");

  return createHash("sha256").update(payload).digest("hex");
}

export function checksumBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
