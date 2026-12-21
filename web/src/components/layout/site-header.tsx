import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-logo";
import { CartNavLink } from "@/components/cart/cart-nav-link";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import type { SessionUser } from "@/lib/auth/guards";

type Props = {
  user: SessionUser | null;
};

export function SiteHeader({ user }: Props) {
  return (
    <header className="sticky top-0 z-40 overflow-visible border-b border-border/70 bg-background/90 backdrop-blur-md">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center gap-2 overflow-visible px-3 py-2 sm:min-h-[5.25rem] sm:gap-3 sm:px-6 sm:py-3">
        <BrandLogo variant="header" priority markOnMobile />
        <nav className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 overflow-visible text-sm sm:gap-1.5">
          <Link
            href="/studio"
            className="hidden min-h-11 items-center rounded-md px-2.5 py-2 text-muted transition hover:text-charcoal min-[400px]:inline-flex"
          >
            Studio
          </Link>
          <Link
            href="/designs"
            className="hidden rounded-md px-2.5 py-2 text-muted transition hover:text-charcoal sm:inline"
          >
            Designs
          </Link>
          {user ? (
            <>
              <Link
                href="/account"
                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-2 py-2 text-muted transition hover:text-charcoal sm:px-2.5"
              >
                Account
              </Link>
              {user.role === "owner" ? (
                <Link
                  href="/admin"
                  className="rounded-md px-2 py-2 text-muted transition hover:text-charcoal sm:px-2.5"
                >
                  Admin
                </Link>
              ) : null}
            </>
          ) : (
            <Link
              href="/login"
              className="inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-2 py-2 text-muted transition hover:text-charcoal sm:px-2.5"
            >
              Sign in
            </Link>
          )}
          <div className="mx-1.5 shrink-0 sm:mx-1">
            <ThemeToggle />
          </div>
          <Link
            href="/studio"
            className="inline-flex min-h-11 items-center rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition hover:bg-accent-hover sm:px-4"
          >
            Create
          </Link>
          {/* Cart sits farthest right, after nav + account controls */}
          <CartNavLink />
        </nav>
      </div>
    </header>
  );
}
