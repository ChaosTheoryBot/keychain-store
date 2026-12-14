import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-logo";
import type { SessionUser } from "@/lib/auth/guards";

type Props = {
  user: SessionUser | null;
};

export function SiteHeader({ user }: Props) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <BrandLogo variant="header" priority />
        <nav className="flex items-center gap-1 text-sm sm:gap-2">
          <Link
            href="/studio"
            className="hidden rounded-md px-3 py-2 text-muted transition hover:text-charcoal sm:inline"
          >
            Studio
          </Link>
          <Link
            href="/designs"
            className="hidden rounded-md px-3 py-2 text-muted transition hover:text-charcoal sm:inline"
          >
            My Designs
          </Link>
          <Link
            href="/configure"
            className="hidden rounded-md px-3 py-2 text-muted transition hover:text-charcoal sm:inline"
          >
            Order
          </Link>
          <Link
            href="/#how-it-works"
            className="hidden rounded-md px-3 py-2 text-muted transition hover:text-charcoal md:inline"
          >
            How It Works
          </Link>
          <Link
            href="/#faq"
            className="hidden rounded-md px-3 py-2 text-muted transition hover:text-charcoal md:inline"
          >
            FAQ
          </Link>
          {user ? (
            <>
              <Link
                href="/account"
                className="rounded-md px-3 py-2 text-muted transition hover:text-charcoal"
              >
                Account
              </Link>
              {user.role === "owner" ? (
                <Link
                  href="/admin"
                  className="rounded-md px-3 py-2 text-muted transition hover:text-charcoal"
                >
                  Admin
                </Link>
              ) : null}
            </>
          ) : (
            <Link
              href="/login"
              className="rounded-md px-3 py-2 text-muted transition hover:text-charcoal"
            >
              Sign in
            </Link>
          )}
          <Link
            href="/studio"
            className="ml-1 rounded-full bg-accent px-4 py-2 font-medium text-white transition hover:bg-accent-hover"
          >
            Create Your Keychain
          </Link>
        </nav>
      </div>
    </header>
  );
}
