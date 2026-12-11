import { guardAdmin, type SessionUser } from "@/lib/auth/guards";

export type AdminAuthzResult =
  | { ok: true; user: SessionUser }
  | {
      ok: false;
      status: 401 | 403;
      error: string;
      code: "unauthenticated" | "forbidden";
    };

/** Server-verified owner check for admin API routes. */
export function requireAdminApi(user: SessionUser | null): AdminAuthzResult {
  const guard = guardAdmin(user);
  if (!guard.ok) {
    if (guard.reason === "unauthenticated") {
      return {
        ok: false,
        status: 401,
        error: "Authentication required",
        code: "unauthenticated",
      };
    }
    return {
      ok: false,
      status: 403,
      error: "Owner role required",
      code: "forbidden",
    };
  }
  return { ok: true, user: guard.user };
}
