import { redirect } from "next/navigation";
import { signOut } from "@/lib/auth/actions";
import { guardAccount } from "@/lib/auth/guards";
import { getPublicSupabaseEnv } from "@/lib/env";
import { getSessionUser } from "@/lib/supabase/server";
import { brand } from "@/config/brand";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    redirect("/login");
  }

  const session = await getSessionUser();
  const guard = guardAccount(session);
  if (!guard.ok) {
    redirect(guard.redirectTo);
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <h1 className="font-display text-3xl font-semibold text-charcoal">
        Your account
      </h1>
      <p className="mt-2 text-muted">
        Signed in as {guard.user.email ?? "your account"} on {brand.name}.
      </p>

      <dl className="mt-10 space-y-4 rounded-2xl border border-border bg-background-elevated p-6 text-sm">
        <div>
          <dt className="text-soft-gray">Email</dt>
          <dd className="mt-1 text-charcoal">{guard.user.email}</dd>
        </div>
        <div>
          <dt className="text-soft-gray">Role</dt>
          <dd className="mt-1 text-charcoal">{guard.user.role ?? "customer"}</dd>
        </div>
      </dl>

      <p className="mt-8 text-sm text-muted">
        Open the{" "}
        <a href="/studio" className="font-semibold text-accent">
          Design Studio
        </a>{" "}
        to create and approve artwork. Order history arrives in a later phase.
        Your data stays private under Row Level Security.
      </p>

      <form action={signOut} className="mt-8">
        <button
          type="submit"
          className="rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-charcoal transition hover:border-soft-gray"
        >
          Sign out
        </button>
      </form>
    </div>
  );
}
