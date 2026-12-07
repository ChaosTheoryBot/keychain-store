import { describe, expect, it } from "vitest";
import {
  canTransitionBatch,
  planOrderOwnerAction,
} from "@/lib/admin/order-actions";
import { requireAdminApi } from "@/lib/admin/authz";
import { classifyProductionFile } from "@/lib/admin/downloads";
import type { SessionUser } from "@/lib/auth/guards";

const owner: SessionUser = {
  id: "owner-1",
  email: "owner@example.com",
  role: "owner",
};

const customer: SessionUser = {
  id: "user-1",
  email: "c@example.com",
  role: "customer",
};

describe("admin authz", () => {
  it("requires owner for admin APIs", () => {
    expect(requireAdminApi(null).ok).toBe(false);
    const asCustomer = requireAdminApi(customer);
    expect(asCustomer.ok).toBe(false);
    if (!asCustomer.ok) {
      expect(asCustomer.status).toBe(403);
    }
    expect(requireAdminApi(owner).ok).toBe(true);
  });
});

describe("order owner actions", () => {
  it("approves for printing from paid + ready jobs", () => {
    const plan = planOrderOwnerAction("approve_for_printing", {
      orderStatus: "paid",
      jobStatuses: ["ready_for_manual_approval"],
    });
    expect(plan.orderStatus).toBe("in_production");
    expect(plan.jobStatus).toBe("approved_for_printing");
  });

  it("rejects approve when no jobs are ready", () => {
    expect(() =>
      planOrderOwnerAction("approve_for_printing", {
        orderStatus: "paid",
        jobStatuses: ["queued", "processing"],
      }),
    ).toThrow(/No jobs are ready/);
  });

  it("marks printing and shipped with enforced transitions", () => {
    const printing = planOrderOwnerAction("mark_printing", {
      orderStatus: "in_production",
      jobStatuses: ["approved_for_printing"],
      batchStatus: "draft",
    });
    expect(printing.batchStatus).toBe("printing");

    const shipped = planOrderOwnerAction("mark_shipped", {
      orderStatus: "in_production",
      jobStatuses: ["approved_for_printing"],
    });
    expect(shipped.orderStatus).toBe("shipped");

    const completed = planOrderOwnerAction("mark_completed", {
      orderStatus: "shipped",
      jobStatuses: ["approved_for_printing"],
    });
    expect(completed.orderStatus).toBe("completed");
  });

  it("blocks illegal ship from pending_payment", () => {
    expect(() =>
      planOrderOwnerAction("mark_shipped", {
        orderStatus: "pending_payment",
        jobStatuses: [],
      }),
    ).toThrow();
  });

  it("batch transitions", () => {
    expect(canTransitionBatch("draft", "printing")).toBe(true);
    expect(canTransitionBatch("printing", "completed")).toBe(true);
    expect(canTransitionBatch("completed", "printing")).toBe(false);
  });
});

describe("file classification", () => {
  it("classifies production downloads", () => {
    expect(classifyProductionFile("stl", "jobs/x/a.stl")).toBe("stl");
    expect(classifyProductionFile("3mf", "jobs/x/a.3mf")).toBe("3mf");
    expect(classifyProductionFile("preview", "jobs/x/p.png")).toBe("preview");
    expect(classifyProductionFile("other", "art/artwork.png")).toBe("artwork");
  });
});
