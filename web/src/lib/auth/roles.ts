export const ROLES = ["customer", "owner"] as const;

export type Role = (typeof ROLES)[number];

export function isOwnerRole(role: string | null | undefined): boolean {
  return role === "owner";
}

export function requireOwnerRole(role: string | null | undefined): void {
  if (!isOwnerRole(role)) {
    throw new Error("Owner role required");
  }
}

export function canAccessAdmin(role: string | null | undefined): boolean {
  return isOwnerRole(role);
}

export function canAccessAccount(userId: string | null | undefined): boolean {
  return Boolean(userId);
}
