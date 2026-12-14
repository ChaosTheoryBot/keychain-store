import Link from "next/link";
import { brand } from "@/config/brand";

export function FinalCta() {
  return (
    <section className="py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="rounded-[2rem] border border-border bg-background-elevated px-8 py-14 text-center sm:px-12">
          <h2 className="font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
            Ready when you are
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-muted">
            Create a flat 2D design, confirm it, and order — we manufacture and
            ship your keychain.
          </p>
          <Link
            href="/signup"
            className="mt-8 inline-flex rounded-full bg-accent px-6 py-3 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover"
          >
            Create Your Keychain
          </Link>
          <p className="mt-4 text-xs text-soft-gray">
            Starting from ${brand.pricing.startingFromUsd} · Shipping separate
          </p>
        </div>
      </div>
    </section>
  );
}
