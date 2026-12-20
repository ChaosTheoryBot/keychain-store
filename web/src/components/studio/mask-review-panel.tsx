"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type MaskReviewState = {
  required: boolean;
  reviewed: boolean;
  reasons: string[];
  originalDataUrl: string | null;
  overlayDataUrl: string | null;
  maskDataUrl: string | null;
  width: number;
  height: number;
};

type Props = {
  review: MaskReviewState;
  busy?: boolean;
  onConfirm: (maskPngBase64: string) => Promise<void> | void;
};

export function MaskReviewPanel({ review, busy, onConfirm }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<Uint8Array | null>(null);
  const [mode, setMode] = useState<"keep" | "remove">("keep");
  const [brush, setBrush] = useState(12);
  const drawing = useRef(false);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const mask = maskRef.current;
    if (!canvas || !mask || !review.originalDataUrl) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, review.width, review.height);
      const overlay = ctx.getImageData(0, 0, review.width, review.height);
      for (let i = 0; i < mask.length; i++) {
        if (mask[i]) continue;
        const o = i * 4;
        overlay.data[o] = Math.round((overlay.data[o] ?? 0) * 0.35 + 190);
        overlay.data[o + 1] = Math.round((overlay.data[o + 1] ?? 0) * 0.3);
        overlay.data[o + 2] = Math.round((overlay.data[o + 2] ?? 0) * 0.3);
      }
      ctx.putImageData(overlay, 0, 0);
    };
    img.src = review.originalDataUrl;
  }, [review.originalDataUrl, review.width, review.height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !review.originalDataUrl || !review.maskDataUrl) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = review.width;
    canvas.height = review.height;
    const original = new Image();
    const maskImg = new Image();
    let loaded = 0;
    const paint = () => {
      loaded++;
      if (loaded < 2) return;
      ctx.drawImage(original, 0, 0, review.width, review.height);
      const maskCanvas = document.createElement("canvas");
      maskCanvas.width = review.width;
      maskCanvas.height = review.height;
      const mctx = maskCanvas.getContext("2d");
      if (!mctx) return;
      mctx.drawImage(maskImg, 0, 0, review.width, review.height);
      const data = mctx.getImageData(0, 0, review.width, review.height).data;
      const mask = new Uint8Array(review.width * review.height);
      for (let i = 0; i < mask.length; i++) {
        mask[i] = (data[i * 4] ?? 0) >= 128 ? 1 : 0;
      }
      maskRef.current = mask;
      redraw();
    };
    original.onload = paint;
    maskImg.onload = paint;
    original.src = review.originalDataUrl;
    maskImg.src = review.maskDataUrl;
  }, [
    redraw,
    review.originalDataUrl,
    review.maskDataUrl,
    review.width,
    review.height,
  ]);

  function paintAt(clientX: number, clientY: number) {
    const canvas = canvasRef.current;
    const mask = maskRef.current;
    if (!canvas || !mask) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.round(((clientX - rect.left) / rect.width) * review.width);
    const y = Math.round(((clientY - rect.top) / rect.height) * review.height);
    const r = Math.max(1, brush);
    const value = mode === "keep" ? 1 : 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const px = x + dx;
        const py = y + dy;
        if (px < 0 || py < 0 || px >= review.width || py >= review.height) continue;
        mask[py * review.width + px] = value;
      }
    }
    redraw();
  }

  async function confirm() {
    const mask = maskRef.current;
    if (!mask) return;
    const canvas = document.createElement("canvas");
    canvas.width = review.width;
    canvas.height = review.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(review.width, review.height);
    for (let i = 0; i < mask.length; i++) {
      const v = mask[i] ? 255 : 0;
      const o = i * 4;
      image.data[o] = v;
      image.data[o + 1] = v;
      image.data[o + 2] = v;
      image.data[o + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    await onConfirm(canvas.toDataURL("image/png"));
  }

  return (
    <div className="mt-6 rounded-2xl border border-amber-300 bg-amber-50 p-4">
      <p className="text-sm font-semibold text-amber-950">
        Review the foreground mask
      </p>
      <p className="mt-1 text-xs text-amber-950">
        Background removal is uncertain for this logo. Paint what to keep, then
        confirm. White artwork on a white background often needs this step.
        Tinted areas will be removed.
      </p>
      {review.reasons.length ? (
        <ul className="mt-2 space-y-1 text-xs text-amber-900">
          {review.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}
      <canvas
        ref={canvasRef}
        className="mt-3 max-h-72 w-full cursor-crosshair rounded-xl object-contain"
        style={{
          backgroundColor: "#c8c5be",
          backgroundImage:
            "linear-gradient(45deg, #9e9a91 25%, transparent 25%), linear-gradient(-45deg, #9e9a91 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #9e9a91 75%), linear-gradient(-45deg, transparent 75%, #9e9a91 75%)",
          backgroundSize: "16px 16px",
          backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
        }}
        onPointerDown={(e) => {
          drawing.current = true;
          paintAt(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (drawing.current) paintAt(e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          drawing.current = false;
        }}
        onPointerLeave={() => {
          drawing.current = false;
        }}
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setMode("keep")}
          className={`min-h-10 rounded-full px-3 py-2 text-xs font-semibold ${
            mode === "keep"
              ? "bg-accent text-accent-foreground"
              : "border border-border bg-background-elevated"
          }`}
        >
          Keep
        </button>
        <button
          type="button"
          onClick={() => setMode("remove")}
          className={`min-h-10 rounded-full px-3 py-2 text-xs font-semibold ${
            mode === "remove"
              ? "bg-accent text-accent-foreground"
              : "border border-border bg-background-elevated"
          }`}
        >
          Remove
        </button>
        <label className="text-xs text-amber-950">
          Brush
          <input
            type="range"
            min={2}
            max={40}
            value={brush}
            onChange={(e) => setBrush(Number(e.target.value))}
            className="ml-2 align-middle"
          />
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() => void confirm()}
          className="min-h-10 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground disabled:opacity-50"
        >
          Use this mask
        </button>
      </div>
    </div>
  );
}
