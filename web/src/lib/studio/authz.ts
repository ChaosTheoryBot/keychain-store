import type { SessionUser } from "@/lib/auth/guards";

export type StudioAuthz =
  | { ok: true; user: SessionUser }
  | { ok: false; status: 401 | 403; message: string };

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
