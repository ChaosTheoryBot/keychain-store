import type { SessionUser } from "@/lib/auth/guards";
import { isOwnerRole } from "@/lib/auth/roles";

export type OrderAccessRow = {
  id: string;
  user_id: string | null;
  email: string;
  public_token: string | null;
};

/**
 * Authorize reading an order. Guest access requires matching public_token.
 * Authenticated customers see only their own; owners see all.
 */
export function canAccessOrder(
  order: OrderAccessRow,
  opts: {
    user: SessionUser | null;
    publicToken?: string | null;
  },
): boolean {
  if (opts.user && isOwnerRole(opts.user.role)) return true;
  if (opts.user && order.user_id && opts.user.id === order.user_id) return true;
  if (
    opts.publicToken &&
    order.public_token &&
    opts.publicToken === order.public_token
  ) {
    return true;
  }
  return false;
}

/**
 * RLS-oriented isolation helper for tests: customer A must not see B's order.
 */
export function ordersAreIsolated(
  viewerUserId: string,
  orderUserId: string | null,
): boolean {
  if (!orderUserId) return false;
  return viewerUserId === orderUserId;
}
