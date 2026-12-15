import Image from "next/image";
import Link from "next/link";
import { brand } from "@/config/brand";

export function Hero() {
  return (
    <section className="hero-wash relative overflow-hidden">
      <div className="mx-auto max-w-6xl px-1 pb-14 pt-2 sm:px-3 sm:pb-16 sm:pt-4 lg:px-4 lg:pb-20 lg:pt-6">
        <div className="animate-fade-up hero-banner-blend relative w-full">
          <Image
            src={brand.heroBanner.src}
            alt={brand.heroBanner.alt}
            width={brand.heroBanner.width}
            height={brand.heroBanner.height}
            priority
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 100vw, 1152px"
            className="hero-banner-image h-auto w-full"
          />
        </div>

        {/* Banner carries the visual headline; keep an accessible page title */}
        <h1 className="sr-only">{brand.heroBanner.headline}</h1>

        <div className="animate-fade-up-delay relative z-10 mx-auto mt-5 max-w-2xl px-3 text-center sm:mt-7 sm:px-0">
          <p className="text-base leading-relaxed text-muted sm:text-lg">
            Design a flat 2D image (AI or plain logo upload), add lines to your
            cart, and we hand-make matching keychains from that artwork.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:mt-7">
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
