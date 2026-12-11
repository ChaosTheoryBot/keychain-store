import Image from "next/image";
import Link from "next/link";
import { brand } from "@/config/brand";

type Props = {
  /** header = compact lockup for nav; full = larger mark */
  variant?: "header" | "full";
  /** onDark = white+teal lockup for charcoal/black backgrounds */
  onDark?: boolean;
  className?: string;
  priority?: boolean;
  linkHome?: boolean;
};

export function BrandLogo({
  variant = "header",
  onDark = false,
  className = "",
  priority = false,
  linkHome = true,
}: Props) {
  const src = onDark
    ? variant === "full"
      ? brand.logo.fullOnDark
      : brand.logo.headerOnDark
    : variant === "full"
      ? brand.logo.full
      : brand.logo.header;

  const image = (
    <Image
      src={src}
      alt={brand.logo.alt}
      width={variant === "full" ? 480 : 220}
      height={variant === "full" ? 240 : 110}
      className={`w-auto ${variant === "header" ? "h-10 sm:h-11" : "h-16 sm:h-20"} ${className}`}
      priority={priority}
    />
  );

  if (!linkHome) return image;

  return (
    <Link
      href="/"
      className="inline-flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={brand.name}
    >
      {image}
    </Link>
  );
}
