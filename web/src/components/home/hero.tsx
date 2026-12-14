import Link from "next/link";
import { brand } from "@/config/brand";

export function Hero() {
  return (
    <section className="hero-wash relative overflow-hidden">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 pb-20 pt-16 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-center lg:gap-16 lg:pb-28 lg:pt-24">
        <div>
          <p className="animate-fade-up font-display text-sm font-semibold uppercase tracking-[0.18em] text-accent">
            {brand.name}
          </p>
          <h1 className="animate-fade-up-delay mt-4 font-display text-4xl font-semibold tracking-tight text-charcoal sm:text-5xl lg:text-6xl">
            Your Ideas. Made Real.
          </h1>
          <p className="animate-fade-up-delay mt-2 text-sm font-semibold uppercase tracking-[0.14em] text-charcoal/70">
            {brand.tagline}
          </p>
          <p className="animate-fade-up-delay-2 mt-5 max-w-xl text-lg leading-relaxed text-muted">
            Design a flat 2D image (AI or plain logo upload), add lines to your
            cart, and we hand-make matching keychains from that artwork.
          </p>
          <div className="animate-fade-up-delay-2 mt-8 flex flex-wrap gap-3">
            <Link
              href="/studio"
              className="inline-flex items-center justify-center rounded-full bg-accent px-6 py-3 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover"
            >
              Create Your Keychain
            </Link>
            <Link
              href="/#how-it-works"
              className="inline-flex items-center justify-center rounded-full border border-border bg-background-elevated px-6 py-3 text-sm font-semibold text-charcoal transition hover:border-soft-gray"
            >
              How It Works
            </Link>
          </div>
        </div>

        <div
          className="animate-float-soft relative mx-auto aspect-square w-full max-w-md"
          aria-hidden="true"
        >
          {/* Abstract geometric preview — not a fabricated product photo */}
          <div className="absolute inset-0 rounded-[2rem] bg-gradient-to-br from-background-elevated via-warm-wash to-accent-muted/60 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.55)]" />
          <div className="absolute left-1/2 top-1/2 h-[58%] w-[58%] -translate-x-1/2 -translate-y-1/2 rounded-[1.4rem] border border-border bg-[#0a0e14] shadow-xl">
            <div className="absolute inset-[12%] rounded-[0.9rem] bg-gradient-to-br from-accent/90 to-accent-hover" />
            <div className="absolute left-1/2 top-[10%] h-4 w-4 -translate-x-1/2 rounded-full bg-background" />
          </div>
          <div className="absolute bottom-6 left-6 right-6 rounded-2xl border border-border bg-background-elevated/90 px-4 py-3 text-center text-xs text-muted backdrop-blur">
            Conceptual preview · You order a flat 2D design; we manufacture it
          </div>
        </div>
      </div>
    </section>
  );
}
