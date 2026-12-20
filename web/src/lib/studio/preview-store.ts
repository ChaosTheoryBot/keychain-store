/**
 * DEV_ONLY in-memory previews when private storage is unavailable.
 * Bytes stay on the server; customer pages draw them on a canvas.
 */

type StoredPreview = {
  userId: string;
  bytes: Buffer;
};

const previews = new Map<string, StoredPreview>();

export function rememberLocalPreview(
  designId: string,
  userId: string,
  bytes: Buffer,
): void {
  previews.set(designId, { userId, bytes });
}

export function readLocalPreview(
  designId: string,
  userId: string,
): Buffer | null {
  const stored = previews.get(designId);
  if (!stored || stored.userId !== userId) return null;
  return stored.bytes;
}
