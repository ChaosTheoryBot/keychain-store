/**
 * Manufacturing job QC statuses (spec §19) + owner actions.
 * Worker never assigns approved_for_printing. Never claim print-ready here.
 */

export const MANUFACTURING_JOB_STATUSES = [
  "queued",
  "processing",
  "needs_review",
  "validated",
  "ready_for_manual_approval",
  "approved_for_printing",
  "failed",
  "cancelled",
] as const;

export type ManufacturingJobStatus =
  (typeof MANUFACTURING_JOB_STATUSES)[number];

/** Display labels matching Phase 3 / spec §19. */
export function jobStatusLabel(status: ManufacturingJobStatus): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "processing":
      return "Processing";
    case "needs_review":
      return "Needs Review";
    case "validated":
      return "Validated";
    case "ready_for_manual_approval":
      return "Ready for Manual Approval";
    case "approved_for_printing":
      return "Approved for Printing";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

const JOB_ALLOWED: Record<
  ManufacturingJobStatus,
  readonly ManufacturingJobStatus[]
> = {
  queued: ["processing", "cancelled"],
  processing: [
    "needs_review",
    "validated",
    "ready_for_manual_approval",
    "failed",
    "queued",
  ],
  needs_review: [
    "ready_for_manual_approval",
    "approved_for_printing",
    "queued",
    "failed",
    "cancelled",
  ],
  validated: [
    "ready_for_manual_approval",
    "approved_for_printing",
    "queued",
    "cancelled",
  ],
  ready_for_manual_approval: [
    "approved_for_printing",
    "queued",
    "failed",
    "cancelled",
  ],
  approved_for_printing: ["cancelled"],
  failed: ["queued", "cancelled"],
  cancelled: ["queued"],
};

export function canTransitionJob(
  from: ManufacturingJobStatus,
  to: ManufacturingJobStatus,
): boolean {
  if (from === to) return true;
  return JOB_ALLOWED[from]?.includes(to) ?? false;
}

export function assertJobTransition(
  from: ManufacturingJobStatus,
  to: ManufacturingJobStatus,
): void {
  if (!canTransitionJob(from, to)) {
    throw new Error(`Invalid manufacturing job transition: ${from} → ${to}`);
  }
}

/** Owner may approve printing only from review / validated / ready states. */
export function canApproveForPrinting(status: ManufacturingJobStatus): boolean {
  return (
    status === "ready_for_manual_approval" ||
    status === "validated" ||
    status === "needs_review"
  );
}

export type JobOwnerAction = "approve" | "retry" | "regenerate" | "reject";

export function nextStatusForJobAction(
  current: ManufacturingJobStatus,
  action: JobOwnerAction,
): ManufacturingJobStatus {
  switch (action) {
    case "approve":
      if (!canApproveForPrinting(current)) {
        throw new Error(
          `Cannot approve for printing from status ${current}`,
        );
      }
      return "approved_for_printing";
    case "retry":
    case "regenerate":
      if (!canTransitionJob(current, "queued")) {
        throw new Error(`Cannot re-queue job from status ${current}`);
      }
      return "queued";
    case "reject":
      if (!canTransitionJob(current, "cancelled")) {
        throw new Error(`Cannot reject job from status ${current}`);
      }
      return "cancelled";
    default:
      throw new Error(`Unknown job action: ${action}`);
  }
}
