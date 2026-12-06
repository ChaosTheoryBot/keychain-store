import Link from "next/link";
import { brand } from "@/config/brand";

export function FinalCta() {
  return (
    <section className="py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="rounded-[2rem] bg-charcoal px-8 py-14 text-center text-white sm:px-12">
          <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Ready when you are
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-white/70">
            Start a design, approve a manufacturable preview, and we&apos;ll
            handle the rest — from geometry to shipping.
          </p>
          <Link
            href="/signup"
            className="mt-8 inline-flex rounded-full bg-accent px-6 py-3 text-sm font-semibold text-white transition hover:bg-accent-hover"
          >
            Create Your Keychain
          </Link>
          <p className="mt-4 text-xs text-white/40">
            Starting from ${brand.pricing.startingFromUsd} · Shipping separate
          </p>
        </div>
      </div>
    </section>
  );
}
