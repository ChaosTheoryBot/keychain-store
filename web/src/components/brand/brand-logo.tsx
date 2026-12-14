import Image from "next/image";
import Link from "next/link";
import { brand } from "@/config/brand";

type Props = {
  /** header = compact lockup (no tiny tagline); full = lockup with tagline */
  variant?: "header" | "full";
  /** Kept for callers; sky lockup is already dark-theme ready. */
  onDark?: boolean;
  className?: string;
  priority?: boolean;
  linkHome?: boolean;
};

export function BrandLogo({
  variant = "header",
  onDark: _onDark = false,
  className = "",
  priority = false,
  linkHome = true,
}: Props) {
  void _onDark;
  const src = variant === "full" ? brand.logo.full : brand.logo.header;

  const image = (
    <Image
      src={src}
      alt={brand.logo.alt}
      width={variant === "full" ? 640 : 480}
      height={variant === "full" ? 300 : 150}
      className={`w-auto ${
        variant === "header"
          ? // Keep wordmark readable at 375px without overlapping nav.
            "h-12 max-h-12 max-w-[9.5rem] object-contain object-left sm:h-[3.75rem] sm:max-h-[3.75rem] sm:max-w-none"
          : "h-16 sm:h-20"
      } ${className}`}
      priority={priority}
    />
  );

  if (!linkHome) return image;

  return (
    <Link
      href="/"
      className="inline-flex shrink-0 items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={brand.name}
    >
      {image}
    </Link>
  );
}
