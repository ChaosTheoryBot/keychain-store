import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-logo";
import { CartNavLink } from "@/components/cart/cart-nav-link";
import type { SessionUser } from "@/lib/auth/guards";

type Props = {
  user: SessionUser | null;
};

export function SiteHeader({ user }: Props) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex h-[4.25rem] max-w-6xl items-center justify-between gap-2 px-4 sm:h-20 sm:gap-3 sm:px-6">
        <BrandLogo variant="header" priority />
        <nav className="flex items-center gap-0.5 text-sm sm:gap-1">
          <Link
            href="/studio"
            className="hidden rounded-md px-2.5 py-2 text-muted transition hover:text-charcoal sm:inline"
          >
            Studio
          </Link>
          <Link
            href="/designs"
            className="hidden rounded-md px-2.5 py-2 text-muted transition hover:text-charcoal md:inline"
          >
            Designs
          </Link>
          <CartNavLink />
          {user ? (
            <>
              <Link
                href="/account"
                className="rounded-md px-2.5 py-2 text-muted transition hover:text-charcoal"
              >
                Account
              </Link>
              {user.role === "owner" ? (
                <Link
                  href="/admin"
                  className="rounded-md px-2.5 py-2 text-muted transition hover:text-charcoal"
                >
                  Admin
                </Link>
              ) : null}
            </>
          ) : (
            <Link
              href="/login"
              className="rounded-md px-2.5 py-2 text-muted transition hover:text-charcoal"
            >
              Sign in
            </Link>
          )}
          <Link
            href="/studio"
            className="ml-1 rounded-full bg-accent px-3.5 py-2 text-sm font-medium text-white transition hover:bg-accent-hover sm:px-4"
          >
            Create
          </Link>
        </nav>
      </div>
    </header>
  );
}
