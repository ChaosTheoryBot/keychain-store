import type { SessionUser } from "@/lib/auth/guards";
import { getPublicSupabaseEnv, isDevOnlyMocksAllowed } from "@/lib/env";
import { getSessionUser } from "@/lib/supabase/server";

/**
 * Resolve studio session.
 * When Supabase is configured: real auth required.
 * When Supabase is NOT configured and DEV_ONLY mocks are allowed (non-production):
 * use a clearly labeled local-dev user so the studio can be exercised without credentials.
 */
export async function resolveStudioSession(): Promise<{
  user: SessionUser | null;
  mode: "supabase" | "dev_only_local" | "unauthenticated";
}> {
  const { configured } = getPublicSupabaseEnv();
  if (configured) {
    const user = await getSessionUser();
    return {
      user,
      mode: user ? "supabase" : "unauthenticated",
    };
  }

  if (isDevOnlyMocksAllowed()) {
    return {
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        email: "dev-only-local@example.invalid",
        role: "customer",
      },
      mode: "dev_only_local",
    };
  }

  return { user: null, mode: "unauthenticated" };
}
