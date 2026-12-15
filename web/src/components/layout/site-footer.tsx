import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-logo";
import { brand } from "@/config/brand";

const FOOTER_LINKS = [
  { href: "/pricing", label: "Pricing" },
  { href: "/shipping", label: "Shipping" },
  { href: "/refunds", label: "Returns & Refunds" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/contact", label: "Contact" },
  { href: "/login", label: "Sign in" },
] as const;

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border bg-warm-wash">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-12 sm:flex-row sm:items-start sm:justify-between sm:px-6">
        <div>
          <BrandLogo variant="header" linkHome />
          <p className="mt-3 max-w-sm text-sm text-muted">{brand.tagline}</p>
          <p className="mt-1 text-xs text-soft-gray">{brand.domain}</p>
          <p className="mt-3 text-sm text-muted">
            <a
              href={`mailto:${brand.supportEmail}`}
              className="font-medium text-charcoal hover:text-accent"
            >
              {brand.supportEmail}
            </a>
          </p>
        </div>
        <nav
          aria-label="Footer"
          className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted"
        >
          {FOOTER_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="hover:text-charcoal"
            >
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="border-t border-border/60 py-4 text-center text-xs text-soft-gray">
        © {new Date().getFullYear()} {brand.name}. All rights reserved.
      </div>
    </footer>
  );
}
