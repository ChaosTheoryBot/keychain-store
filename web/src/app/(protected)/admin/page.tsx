import { redirect } from "next/navigation";
import { guardAdmin } from "@/lib/auth/guards";
import { getPublicSupabaseEnv } from "@/lib/env";
import { getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    redirect("/login");
  }

  const session = await getSessionUser();
  const guard = guardAdmin(session);
  if (!guard.ok) {
    redirect(guard.redirectTo);
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <p className="text-sm font-semibold uppercase tracking-wider text-accent">
        Owner only
      </p>
      <h1 className="mt-2 font-display text-3xl font-semibold text-charcoal">
        Production dashboard
      </h1>
      <p className="mt-3 text-muted">
        Access verified server-side via <code className="text-sm">profiles.role
        = owner</code>. Queue, approvals, NFC tracking, and shipping controls
        arrive in Phase 5. This page confirms the admin guard works.
      </p>
      <ul className="mt-8 list-disc space-y-2 pl-5 text-sm text-muted">
        <li>New / paid orders</li>
        <li>Manufacturing job status</li>
        <li>Approve for printing · mark shipped</li>
      </ul>
    </div>
  );
}
