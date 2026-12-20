"use client";

import { useEffect, useRef, useState } from "react";
import {
  snapHexToInventory,
  type FilamentPaletteEntry,
} from "@/config/filament-inventory";
import {
  storeColorName,
  type LogoColorElement,
} from "@/lib/studio/logo-colors";
import {
  clampLogoPreviewZoom,
  LOGO_PREVIEW_MAX_ZOOM,
  LOGO_PREVIEW_MIN_ZOOM,
  logoPreviewPixelFromClick,
} from "@/lib/studio/logo-preview-hit";

type Props = {
  rgba: Uint8Array;
  width: number;
  height: number;
  labels: Int32Array;
  elements: LogoColorElement[];
  inventory: readonly FilamentPaletteEntry[];
  canUndo: boolean;
  onRecolor: (elementId: number, hex: string) => void;
  onUndo: () => void;
};

export function LogoColorPreview({
  rgba,
  width,
  height,
  labels,
  elements,
  inventory,
  canUndo,
  onRecolor,
  onUndo,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [zoom, setZoom] = useState(LOGO_PREVIEW_MIN_ZOOM);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(width, height);
    image.data.set(rgba);
    if (selectedId != null) {
      for (let i = 0; i < labels.length; i++) {
        const o = i * 4;
        if (labels[i] === selectedId) continue;
        image.data[o] = Math.round((image.data[o] ?? 0) * 0.38 + 245 * 0.62);
        image.data[o + 1] = Math.round((image.data[o + 1] ?? 0) * 0.38 + 245 * 0.62);
        image.data[o + 2] = Math.round((image.data[o + 2] ?? 0) * 0.38 + 240 * 0.62);
      }
      const outlineRadius = 2;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          if (labels[i] !== selectedId) continue;
          let edge = false;
          for (let dy = -outlineRadius; dy <= outlineRadius && !edge; dy++) {
            for (let dx = -outlineRadius; dx <= outlineRadius; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx;
              const ny = y + dy;
              if (
                nx < 0 ||
                ny < 0 ||
                nx >= width ||
                ny >= height ||
                labels[ny * width + nx] !== selectedId
              ) {
                edge = true;
                break;
              }
            }
          }
          if (!edge) continue;
          const o = i * 4;
          image.data[o] = 255;
          image.data[o + 1] = 45;
          image.data[o + 2] = 149;
          image.data[o + 3] = 255;
        }
      }
    }
    ctx.putImageData(image, 0, 0);
  }, [rgba, width, height, labels, selectedId]);

  useEffect(() => {
    setSelectedId(null);
  }, [labels, elements]);

  useEffect(() => {
    setZoom(LOGO_PREVIEW_MIN_ZOOM);
    setSelectedId(null);
  }, [width, height]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || zoom <= LOGO_PREVIEW_MIN_ZOOM) return;
    viewport.scrollLeft = Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2);
    viewport.scrollTop = Math.max(0, (viewport.scrollHeight - viewport.clientHeight) / 2);
  }, [zoom, width, height]);

  const selected = elements.find((element) => element.id === selectedId) ?? null;
  const canZoomIn = zoom < LOGO_PREVIEW_MAX_ZOOM;
  const canZoomOut = zoom > LOGO_PREVIEW_MIN_ZOOM;

  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs font-normal text-muted">
        Click a logo element to see its color and change it. The selected
        element stays bright with a pink outline. Each word is one element, so
        the whole word changes together. Zoom in to inspect small letters, then
        zoom back out.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() =>
            setZoom((current) => clampLogoPreviewZoom(current + 1))
          }
          disabled={!canZoomIn}
          className="min-h-12 rounded-full border border-border px-4 py-3 text-sm font-semibold text-charcoal disabled:opacity-50"
        >
          Zoom in
        </button>
        <button
          type="button"
          onClick={() =>
            setZoom((current) => clampLogoPreviewZoom(current - 1))
          }
          disabled={!canZoomOut}
          className="min-h-12 rounded-full border border-border px-4 py-3 text-sm font-semibold text-charcoal disabled:opacity-50"
        >
          Zoom out
        </button>
        <span className="text-xs font-normal text-muted" role="status">
          {zoom}×
        </span>
        {canUndo ? (
          <button
            type="button"
            onClick={onUndo}
            className="min-h-12 rounded-full border border-border px-4 py-3 text-sm font-semibold text-charcoal"
          >
            Undo color
          </button>
        ) : null}
      </div>
      <div
        ref={viewportRef}
        className={`rounded-xl ${
          zoom > 1
            ? "max-h-[min(70vh,32rem)] overflow-auto"
            : "overflow-hidden"
        }`}
        style={{
          backgroundColor: "#2a2a2a",
          backgroundImage:
            "linear-gradient(45deg, #3a3a3a 25%, transparent 25%), linear-gradient(-45deg, #3a3a3a 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #3a3a3a 75%), linear-gradient(-45deg, transparent 75%, #3a3a3a 75%)",
          backgroundSize: "16px 16px",
          backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
        }}
      >
        <canvas
          ref={canvasRef}
          className={`cursor-pointer bg-transparent ${
            zoom > 1
              ? "max-h-none max-w-none"
              : "max-h-56 w-full object-contain"
          }`}
          style={{
            imageRendering: "pixelated",
            width: zoom > 1 ? `${zoom * 100}%` : undefined,
            height: zoom > 1 ? "auto" : undefined,
          }}
          onClick={(event) => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            const pixel = logoPreviewPixelFromClick({
              clientX: event.clientX,
              clientY: event.clientY,
              rect,
              width,
              height,
            });
            if (!pixel) {
              setSelectedId(null);
              return;
            }
            const id = labels[pixel.y * width + pixel.x] ?? -1;
            setSelectedId(id >= 0 ? id : null);
          }}
        />
      </div>
      {selected ? (
        <p className="text-xs font-semibold text-charcoal" role="status">
          Selected element is highlighted on the logo.
        </p>
      ) : null}
      {selected ? (
        <div
          className="rounded-2xl border border-border bg-background-elevated p-3"
          role="dialog"
          aria-label="Logo element color"
        >
          <p className="text-sm font-medium text-charcoal">
            This element is{" "}
            {storeColorName(
              snapHexToInventory(selected.hex, inventory),
              inventory,
            )}{" "}
            ({selected.hex.toUpperCase()})
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {inventory.map((filament) => {
              const hex = (filament.hex ?? filament.colorHex ?? "").toUpperCase();
              const name = filament.name ?? filament.colorName ?? hex;
              return (
                <button
                  key={hex}
                  type="button"
                  onClick={() => onRecolor(selected.id, hex)}
                  className={`flex min-h-12 items-center gap-2 rounded-full border px-3 py-2 text-sm ${
                    selected.hex.toUpperCase() === hex
                      ? "border-accent bg-warm-wash font-semibold text-charcoal"
                      : "border-border bg-background-elevated text-charcoal"
                  }`}
                >
                  <span
                    className="h-4 w-4 rounded-full border border-border"
                    style={{ background: hex }}
                  />
                  {name}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setSelectedId(null)}
            className="mt-3 inline-flex min-h-12 items-center text-sm font-semibold text-accent"
          >
            Close
          </button>
        </div>
      ) : null}
    </div>
  );
}
