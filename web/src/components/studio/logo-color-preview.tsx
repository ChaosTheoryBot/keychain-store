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

type Props = {
  rgba: Uint8Array;
  width: number;
  height: number;
  labels: Int32Array;
  elements: LogoColorElement[];
  inventory: readonly FilamentPaletteEntry[];
  onRecolor: (elementId: number, hex: string) => void;
};

export function LogoColorPreview({
  rgba,
  width,
  height,
  labels,
  elements,
  inventory,
  onRecolor,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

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

  const selected = elements.find((element) => element.id === selectedId) ?? null;

  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs font-normal text-muted">
        Click a logo element to see its color and change it. The selected
        element stays bright with a pink outline. Each word is one element, so
        the whole word changes together.
      </p>
      <canvas
        ref={canvasRef}
        className="max-h-56 w-full cursor-pointer rounded-xl bg-warm-wash object-contain"
        style={{ imageRendering: "pixelated" }}
        onClick={(event) => {
          const canvas = canvasRef.current;
          if (!canvas) return;
          const rect = canvas.getBoundingClientRect();
          const scale = Math.min(rect.width / width, rect.height / height);
          const drawW = width * scale;
          const drawH = height * scale;
          const offsetX = (rect.width - drawW) / 2;
          const offsetY = (rect.height - drawH) / 2;
          const localX = event.clientX - rect.left - offsetX;
          const localY = event.clientY - rect.top - offsetY;
          if (localX < 0 || localY < 0 || localX >= drawW || localY >= drawH) {
            setSelectedId(null);
            return;
          }
          const x = Math.min(width - 1, Math.max(0, Math.floor(localX / scale)));
          const y = Math.min(height - 1, Math.max(0, Math.floor(localY / scale)));
          const id = labels[y * width + x] ?? -1;
          setSelectedId(id >= 0 ? id : null);
        }}
      />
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
