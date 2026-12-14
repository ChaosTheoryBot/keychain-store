"use client";

type Props = {
  imageUrl?: string | null;
  title?: string;
  className?: string;
};

/**
 * Flat 2D design preview for MakerWorld image-to-keychain handoff.
 * (3D Contour/Shape preview is archived under web/src/archive/.)
 */
export function DesignPreview2d({
  imageUrl,
  title = "Design preview",
  className,
}: Props) {
  return (
    <div
      className={`overflow-hidden rounded-2xl border border-border bg-warm-wash ${className ?? ""}`}
    >
      <div className="flex aspect-square items-center justify-center p-4 sm:p-6">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt={title}
            className="max-h-full max-w-full object-contain drop-shadow-sm"
          />
        ) : (
          <div className="max-w-[16rem] text-center">
            <p className="font-display text-lg font-semibold text-charcoal">
              Your 2D design
            </p>
            <p className="mt-2 text-sm text-muted">
              Generate with AI or upload a plain logo. The flat image is what
              Shock converts in MakerWorld.
            </p>
          </div>
        )}
      </div>
      <p className="border-t border-border bg-background-elevated px-3 py-2 text-center text-[11px] font-semibold uppercase tracking-wider text-soft-gray">
        Flat 2D · MakerWorld-ready
      </p>
    </div>
  );
}
