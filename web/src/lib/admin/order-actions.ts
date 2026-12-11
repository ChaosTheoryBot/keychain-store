/**
 * Owner order / production action transitions with audit metadata.
 * Enforces order status machine from lib/orders/status.ts.
 */

import {
  assertTransition,
  canTransition,
  type OrderStatus,
} from "@/lib/orders/status";
import {
  assertJobTransition,
  canApproveForPrinting,
  type ManufacturingJobStatus,
} from "@/lib/manufacturing/job-status";

export const PRINT_BATCH_STATUSES = [
  "draft",
  "ready",
  "printing",
  "completed",
  "cancelled",
] as const;

export type PrintBatchStatus = (typeof PRINT_BATCH_STATUSES)[number];

const BATCH_ALLOWED: Record<PrintBatchStatus, readonly PrintBatchStatus[]> = {
  draft: ["ready", "printing", "cancelled"],
  ready: ["printing", "cancelled"],
  printing: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export function canTransitionBatch(
  from: PrintBatchStatus,
  to: PrintBatchStatus,
): boolean {
  if (from === to) return true;
  return BATCH_ALLOWED[from]?.includes(to) ?? false;
}

export function assertBatchTransition(
  from: PrintBatchStatus,
  to: PrintBatchStatus,
): void {
  if (!canTransitionBatch(from, to)) {
    throw new Error(`Invalid print batch transition: ${from} → ${to}`);
  }
}

export type OrderOwnerAction =
  | "approve_for_printing"
  | "mark_printing"
  | "mark_completed"
  | "mark_shipped";

export type OrderActionPlan = {
  orderStatus?: OrderStatus;
  jobStatus?: ManufacturingJobStatus;
  batchStatus?: PrintBatchStatus;
  auditAction: string;
  requireJobIds?: boolean;
};

/**
 * Plan owner button actions. Throws if the transition is illegal.
 */
export function planOrderOwnerAction(
  action: OrderOwnerAction,
  opts: {
    orderStatus: OrderStatus;
    jobStatuses: ManufacturingJobStatus[];
    batchStatus?: PrintBatchStatus | null;
  },
): OrderActionPlan {
  switch (action) {
    case "approve_for_printing": {
      if (!["paid", "in_production"].includes(opts.orderStatus)) {
        throw new Error(
          `Approve for printing requires paid/in_production order (have ${opts.orderStatus})`,
        );
      }
      const approvable = opts.jobStatuses.filter(canApproveForPrinting);
      if (approvable.length === 0) {
        throw new Error(
          "No jobs are ready for manual approval / validated / needs review",
        );
      }
      for (const s of approvable) {
        assertJobTransition(s, "approved_for_printing");
      }
      const plan: OrderActionPlan = {
        jobStatus: "approved_for_printing",
        auditAction: "order.approve_for_printing",
        requireJobIds: true,
      };
      if (opts.orderStatus === "paid") {
        assertTransition("paid", "in_production");
        plan.orderStatus = "in_production";
      }
      return plan;
    }
    case "mark_printing": {
      if (opts.orderStatus !== "in_production" && opts.orderStatus !== "paid") {
        throw new Error(
          `Mark printing requires in_production (or paid after approve); have ${opts.orderStatus}`,
        );
      }
      const fromBatch = (opts.batchStatus ?? "draft") as PrintBatchStatus;
      assertBatchTransition(fromBatch, "printing");
      const plan: OrderActionPlan = {
        batchStatus: "printing",
        auditAction: "order.mark_printing",
      };
      if (opts.orderStatus === "paid") {
        assertTransition("paid", "in_production");
        plan.orderStatus = "in_production";
      }
      return plan;
    }
    case "mark_completed": {
      // QC / batch complete while in production; order completion is after ship.
      if (opts.orderStatus === "shipped") {
        assertTransition("shipped", "completed");
        return {
          orderStatus: "completed",
          auditAction: "order.mark_completed",
        };
      }
      if (opts.orderStatus !== "in_production") {
        throw new Error(
          `Mark completed (QC) requires in_production or shipped; have ${opts.orderStatus}`,
        );
      }
      const fromBatch = (opts.batchStatus ?? "printing") as PrintBatchStatus;
      if (fromBatch !== "completed") {
        assertBatchTransition(
          fromBatch === "draft" || fromBatch === "ready"
            ? "printing"
            : fromBatch,
          "completed",
        );
      }
      return {
        batchStatus: "completed",
        auditAction: "order.mark_qc_completed",
      };
    }
    case "mark_shipped": {
      if (!canTransition(opts.orderStatus, "shipped")) {
        throw new Error(
          `Cannot mark shipped from order status ${opts.orderStatus}`,
        );
      }
      assertTransition(opts.orderStatus, "shipped");
      return {
        orderStatus: "shipped",
        auditAction: "order.mark_shipped",
      };
    }
    default:
      throw new Error(`Unknown order action: ${action}`);
  }
}
