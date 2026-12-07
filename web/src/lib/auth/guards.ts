import { canAccessAccount, canAccessAdmin, type Role } from "./roles";

export type SessionUser = {
  id: string;
  email: string | null;
  role: Role | null;
};

export type GuardResult =
  | { ok: true; user: SessionUser }
  | { ok: false; reason: "unauthenticated" | "forbidden"; redirectTo: string };

export function guardAccount(
  user: SessionUser | null,
  loginPath = "/login",
): GuardResult {
  if (!user || !canAccessAccount(user.id)) {
    return {
      ok: false,
      reason: "unauthenticated",
      redirectTo: `${loginPath}?next=/account`,
    };
  }
  return { ok: true, user };
}

export function guardAdmin(
  user: SessionUser | null,
  loginPath = "/login",
): GuardResult {
  if (!user || !canAccessAccount(user.id)) {
    return {
      ok: false,
      reason: "unauthenticated",
      redirectTo: `${loginPath}?next=/admin`,
    };
  }
  if (!canAccessAdmin(user.role)) {
    return { ok: false, reason: "forbidden", redirectTo: "/account" };
  }
  return { ok: true, user };
}
