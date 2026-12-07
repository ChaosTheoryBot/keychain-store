import Link from "next/link";
import { brand } from "@/config/brand";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border bg-warm-wash">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-12 sm:flex-row sm:items-start sm:justify-between sm:px-6">
        <div>
          <p className="font-display text-lg font-semibold text-charcoal">
            {brand.name}
          </p>
          <p className="mt-2 max-w-sm text-sm text-muted">{brand.tagline}</p>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
          <Link href="/privacy" className="hover:text-charcoal">
            Privacy Policy
          </Link>
          <Link href="/terms" className="hover:text-charcoal">
            Terms of Service
          </Link>
          <Link href="/login" className="hover:text-charcoal">
            Sign in
          </Link>
          <a href={`mailto:${brand.supportEmail}`} className="hover:text-charcoal">
            Contact
          </a>
        </div>
      </div>
      <div className="border-t border-border/60 py-4 text-center text-xs text-soft-gray">
        © {new Date().getFullYear()} {brand.name}. All rights reserved.
      </div>
    </footer>
  );
}
