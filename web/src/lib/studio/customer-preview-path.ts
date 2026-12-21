/** Same-origin customer preview. Never a storage download URL. */
export function customerPreviewPath(designId: string): string {
  return `/api/studio/preview?designId=${encodeURIComponent(designId)}`;
}
