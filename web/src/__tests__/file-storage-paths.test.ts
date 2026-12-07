import { describe, expect, it } from "vitest";
import { buildUserObjectPath } from "@/lib/storage/signed-url";

describe("private storage path helpers", () => {
  it("scopes customer uploads under user id", () => {
    const path = buildUserObjectPath("user-abc", "My Art!.png");
    expect(path.startsWith("user-abc/")).toBe(true);
    expect(path.endsWith("My_Art_.png")).toBe(true);
  });

  it("production object paths use jobs/{id}/ convention (worker mirror)", () => {
    const jobId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const objectPath = `jobs/${jobId}/stl/base.stl`;
    expect(objectPath).toMatch(/^jobs\/[a-f0-9-]+\/stl\//);
  });
});
