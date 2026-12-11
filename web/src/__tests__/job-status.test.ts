import { describe, expect, it } from "vitest";
import {
  canApproveForPrinting,
  canTransitionJob,
  jobStatusLabel,
  nextStatusForJobAction,
} from "@/lib/manufacturing/job-status";

describe("manufacturing job status machine", () => {
  it("labels match spec §19 display names", () => {
    expect(jobStatusLabel("processing")).toBe("Processing");
    expect(jobStatusLabel("needs_review")).toBe("Needs Review");
    expect(jobStatusLabel("validated")).toBe("Validated");
    expect(jobStatusLabel("ready_for_manual_approval")).toBe(
      "Ready for Manual Approval",
    );
    expect(jobStatusLabel("approved_for_printing")).toBe(
      "Approved for Printing",
    );
    expect(jobStatusLabel("failed")).toBe("Failed");
  });

  it("allows owner approve only from review-like states", () => {
    expect(canApproveForPrinting("ready_for_manual_approval")).toBe(true);
    expect(canApproveForPrinting("validated")).toBe(true);
    expect(canApproveForPrinting("needs_review")).toBe(true);
    expect(canApproveForPrinting("queued")).toBe(false);
    expect(canApproveForPrinting("processing")).toBe(false);
    expect(canApproveForPrinting("failed")).toBe(false);
  });

  it("enforces transitions for retry / reject / approve", () => {
    expect(nextStatusForJobAction("failed", "retry")).toBe("queued");
    expect(nextStatusForJobAction("failed", "regenerate")).toBe("queued");
    expect(nextStatusForJobAction("ready_for_manual_approval", "approve")).toBe(
      "approved_for_printing",
    );
    expect(nextStatusForJobAction("needs_review", "reject")).toBe("cancelled");
    expect(() => nextStatusForJobAction("queued", "approve")).toThrow(
      /Cannot approve/,
    );
    expect(canTransitionJob("processing", "ready_for_manual_approval")).toBe(
      true,
    );
    expect(canTransitionJob("approved_for_printing", "queued")).toBe(false);
  });
});
