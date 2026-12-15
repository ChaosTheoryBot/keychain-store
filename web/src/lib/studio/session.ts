import type { SessionUser } from "@/lib/auth/guards";
import { getPublicSupabaseEnv, isDevOnlyMocksAllowed } from "@/lib/env";
import { getSessionUser } from "@/lib/supabase/server";

/**
 * Resolve studio session.
 * When Supabase is configured: prefer a real auth session.
 * When there is no session and DEV_ONLY mocks are allowed (non-production):
 * use a clearly labeled local-dev user so the studio can be exercised without
 * credentials (including when committed public Supabase defaults mark the
 * project "configured").
 */
export async function resolveStudioSession(): Promise<{
  user: SessionUser | null;
  mode: "supabase" | "dev_only_local" | "unauthenticated";
}> {
  const { configured } = getPublicSupabaseEnv();
  if (configured) {
    const user = await getSessionUser();
    if (user) {
      return { user, mode: "supabase" };
    }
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
