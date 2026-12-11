import type { SessionUser } from "@/lib/auth/guards";

export type StudioAuthz =
  | { ok: true; user: SessionUser }
  | { ok: false; status: 401 | 403; message: string };

export type OwnedDesignRow = {
  id: string;
  user_id: string | null;
};

export type OwnedDesignResult =
  | { ok: true; design: OwnedDesignRow }
  | { ok: false; status: 404; code: "not_found"; message: string };

/**
 * Design Studio requires an authenticated user — no anonymous generation.
 */
export function requireStudioUser(user: SessionUser | null): StudioAuthz {
  if (!user?.id) {
    return {
      ok: false,
      status: 401,
      message:
        "Sign in required to use the Design Studio. Anonymous generation is disabled.",
    };
  }
  return { ok: true, user };
}

/**
 * Ensure a design/asset/generation row belongs to the caller (or owner).
 */
export function assertOwnsResource(
  user: SessionUser,
  ownerUserId: string | null | undefined,
): boolean {
  if (!ownerUserId) return false;
  if (user.role === "owner") return true;
  return user.id === ownerUserId;
}

/**
 * Server-side design write gate — do not rely on RLS alone.
 * Fails closed when the row is missing or not owned by the caller.
 */
export function requireOwnedDesign(
  user: SessionUser,
  design: OwnedDesignRow | null | undefined,
): OwnedDesignResult {
  if (!design?.id || !assertOwnsResource(user, design.user_id)) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Design not found.",
    };
  }
  return { ok: true, design };
}
