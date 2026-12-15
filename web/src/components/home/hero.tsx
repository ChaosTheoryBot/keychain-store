import Image from "next/image";
import Link from "next/link";
import { brand } from "@/config/brand";

export function Hero() {
  return (
    <section className="hero-wash relative overflow-hidden">
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 sm:pb-20 sm:pt-10 lg:pb-24 lg:pt-12">
        <div className="animate-fade-up relative w-full overflow-hidden rounded-2xl border border-border/70 shadow-[0_24px_60px_-36px_rgba(0,0,0,0.75)] sm:rounded-3xl">
          <Image
            src={brand.heroBanner.src}
            alt={brand.heroBanner.alt}
            width={brand.heroBanner.width}
            height={brand.heroBanner.height}
            priority
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 100vw, 1152px"
            className="h-auto w-full"
          />
        </div>

        {/* Banner carries the visual headline; keep an accessible page title */}
        <h1 className="sr-only">{brand.heroBanner.headline}</h1>

        <div className="animate-fade-up-delay mx-auto mt-8 max-w-2xl text-center sm:mt-10">
          <p className="text-base leading-relaxed text-muted sm:text-lg">
            Design a flat 2D image (AI or plain logo upload), add lines to your
            cart, and we hand-make matching keychains from that artwork.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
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
      </div>
    </section>
  );
}
