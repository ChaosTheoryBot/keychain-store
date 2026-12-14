import { describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/auth/signout/route";

describe("sign-out HTTP methods", () => {
  it("rejects GET so cross-site navigations cannot clear the session", async () => {
    const res = await GET();
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });

  it("exports POST for form sign-out", () => {
    expect(typeof POST).toBe("function");
  });
});
