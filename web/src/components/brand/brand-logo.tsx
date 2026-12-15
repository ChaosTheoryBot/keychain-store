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
  // Match public/brand asset aspect so Next/Image does not crop.
  const size =
    variant === "full"
      ? { width: 1600, height: 552 }
      : { width: 900, height: 331 };

  const image = (
    <Image
      src={src}
      alt={brand.logo.alt}
      width={size.width}
      height={size.height}
      className={`w-auto max-w-none shrink-0 overflow-visible object-contain object-left ${
        variant === "header"
          ? // Height-driven; leave width free so hex + wordmark stay unclipped.
            "h-12 sm:h-14 md:h-16"
          : "h-16 sm:h-20"
      } ${className}`}
      priority={priority}
    />
  );

  if (!linkHome) return image;

  return (
    <Link
      href="/"
      className="inline-flex shrink-0 items-center overflow-visible focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={brand.name}
    >
      {image}
    </Link>
  );
}
