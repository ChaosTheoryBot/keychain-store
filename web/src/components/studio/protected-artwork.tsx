"use client";

import { useEffect, useRef } from "react";

type Props = {
  src: string | null;
  alt: string;
  className?: string;
};

/**
 * Draw generated artwork on a canvas so customer pages have no image URL,
 * download button, or save link.
 */
export function ProtectedArtwork({ src, alt, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !src) return;
    let cancelled = false;
    const objectUrls: string[] = [];

    void (async () => {
      try {
        let blob: Blob;
        if (src.startsWith("data:")) {
          const res = await fetch(src);
          blob = await res.blob();
        } else {
          const res = await fetch(src, { credentials: "same-origin" });
          if (!res.ok) return;
          blob = await res.blob();
        }
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        objectUrls.push(url);
        const image = new Image();
        image.onload = () => {
          if (cancelled) return;
          canvas.width = image.naturalWidth || image.width;
          canvas.height = image.naturalHeight || image.height;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image, 0, 0);
        };
        image.src = url;
      } catch {
        /* preview stays empty */
      }
    })();

    return () => {
      cancelled = true;
      for (const url of objectUrls) URL.revokeObjectURL(url);
    };
  }, [src]);

  if (!src) return null;

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={alt}
      className={className}
      onContextMenu={(event) => event.preventDefault()}
    />
  );
}
