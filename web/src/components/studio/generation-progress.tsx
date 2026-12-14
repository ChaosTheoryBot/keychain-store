"use client";

import { GENERATION_STAGES, type StageProgress } from "@/lib/studio/generation-stages";

type Props = {
  progress: StageProgress | null;
  className?: string;
};

export function GenerationProgress({ progress, className }: Props) {
  if (!progress) return null;
  return (
    <div
      className={className}
      role="status"
      aria-live="polite"
      aria-label={`Generation progress ${progress.percent}%`}
    >
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="font-semibold text-charcoal">
          {progress.done ? "Ready" : progress.label}
        </span>
        <span className="tabular-nums text-soft-gray">{progress.percent}%</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-warm-wash">
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-300 ease-out"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
      <ol className="mt-3 flex flex-wrap gap-1.5">
        {GENERATION_STAGES.map((s, i) => {
          const active = !progress.done && i === progress.activeIndex;
          const complete = progress.done || i < progress.activeIndex;
          return (
            <li
              key={s.id}
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                complete
                  ? "bg-accent/15 text-accent"
                  : active
                    ? "bg-accent text-accent-foreground"
                    : "bg-warm-wash text-soft-gray"
              }`}
            >
              {s.label}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
