"use client";

import type { QualityAssessment } from "@/lib/image-pipeline/quality-gate";

type Props = {
  assessment: QualityAssessment | null;
  className?: string;
};

export function QualityGatePanel({ assessment, className }: Props) {
  if (!assessment) return null;
  const tone =
    assessment.outcome === "reject"
      ? "border-red-200 bg-red-50 text-red-900"
      : assessment.outcome === "accept_with_warning"
        ? "border-amber-200 bg-amber-50 text-amber-950"
        : "border-emerald-200 bg-emerald-50 text-emerald-950";
  const title =
    assessment.outcome === "reject"
      ? "Needs a better file"
      : assessment.outcome === "accept_with_warning"
        ? "Usable — with notes"
        : "Looks good for printing";

  return (
    <div className={`mt-3 rounded-xl border px-3 py-3 text-sm ${tone} ${className ?? ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">{title}</p>
        <p className="text-xs font-semibold tabular-nums">
          Quality score {assessment.score}/100
        </p>
      </div>
      {assessment.reasons.length ? (
        <ul className="mt-2 space-y-1 text-xs">
          {assessment.reasons.map((r) => (
            <li key={r.code + r.message}>
              {r.severity === "reject" ? "✗" : r.severity === "warning" ? "⚠" : "•"}{" "}
              {r.message}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs opacity-80">
          Sharp, flat, and die-cut friendly — ready to generate.
        </p>
      )}
    </div>
  );
}
