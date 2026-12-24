import Link from "next/link";
import { redirect } from "next/navigation";
import { guardAdmin } from "@/lib/auth/guards";
import { getPublicSupabaseEnv } from "@/lib/env";
import { getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const NAV = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/orders/labels", label: "Labels" },
  { href: "/admin/filaments", label: "Filaments" },
  { href: "/admin/pricing", label: "Pricing" },
  { href: "/admin/studio", label: "Studio" },
  { href: "/admin/designs", label: "Designs" },
  { href: "/admin/messages", label: "Messages" },
] as const;

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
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
    <div className="admin-shell min-h-full bg-[radial-gradient(ellipse_at_top,_var(--accent-muted)_0%,_transparent_55%)]">
      <div className="admin-shell-inner mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <header className="admin-chrome mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wider text-accent">
              Owner only · server-verified
            </p>
            <h1 className="mt-1 font-display text-3xl font-semibold text-charcoal">
              Production dashboard
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted">
              2D pivot: download each customer design image and convert it in
              MakerWorld. Update order status (new → in production → shipped),
              print shipping labels, and track NFC destination URLs.
            </p>
          </div>
          <nav className="flex flex-wrap gap-2 text-sm">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-md border border-border bg-background-elevated px-3 py-2 text-charcoal transition hover:border-accent hover:text-accent"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </header>
        {children}
      </div>
    </div>
  );
}
