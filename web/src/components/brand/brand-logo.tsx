import Image from "next/image";
import Link from "next/link";
import { brand } from "@/config/brand";

type Props = {
  /** header = compact lockup (no tiny tagline); full = lockup with tagline */
  variant?: "header" | "full";
  /** Kept for callers; lockup assets now switch with the theme. */
  onDark?: boolean;
  className?: string;
  priority?: boolean;
  linkHome?: boolean;
  /** Phone header shows the hex graphic only so the wordmark cannot collide. */
  markOnMobile?: boolean;
};

function LogoImage({
  src,
  width,
  height,
  className,
  priority,
}: {
  src: string;
  width: number;
  height: number;
  className: string;
  priority?: boolean;
}) {
  return (
    <Image
      src={src}
      alt={brand.logo.alt}
      width={width}
      height={height}
      className={className}
      priority={priority}
      unoptimized
    />
  );
}

export function BrandLogo({
  variant = "header",
  onDark: _onDark = false,
  className = "",
  priority = false,
  linkHome = true,
  markOnMobile = false,
}: Props) {
  void _onDark;
  const lockup =
    variant === "full"
      ? {
          dark: brand.logo.full,
          light: brand.logo.fullOnLight,
          width: 1600,
          height: 552,
          className: `h-16 w-auto max-w-none shrink-0 overflow-visible object-contain object-left sm:h-20 ${className}`,
        }
      : {
          dark: brand.logo.header,
          light: brand.logo.headerOnLight,
          width: 900,
          height: 331,
          className: `h-12 w-auto max-w-none shrink-0 overflow-visible object-contain object-left sm:h-14 md:h-16 ${className}`,
        };

  const image = (
    <>
      {markOnMobile ? (
        <span className="inline-flex sm:hidden">
          <LogoImage
            src={brand.logo.markOnLight}
            width={254}
            height={279}
            className={`h-11 w-11 shrink-0 object-contain dark:hidden ${className}`}
            priority={priority}
          />
          <LogoImage
            src={brand.logo.mark}
            width={254}
            height={279}
            className={`hidden h-11 w-11 shrink-0 object-contain dark:block ${className}`}
            priority={priority}
          />
        </span>
      ) : null}
      <span className={markOnMobile ? "hidden sm:inline-flex" : "inline-flex"}>
        <LogoImage
          src={lockup.light}
          width={lockup.width}
          height={lockup.height}
          className={`${lockup.className} dark:hidden`}
          priority={priority}
        />
        <LogoImage
          src={lockup.dark}
          width={lockup.width}
          height={lockup.height}
          className={`hidden ${lockup.className} dark:inline-block`}
          priority={priority}
        />
      </span>
    </>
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
