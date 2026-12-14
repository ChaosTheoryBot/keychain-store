"use client";

import Link from "next/link";
import { useCart } from "@/components/cart/cart-provider";

export function CartNavLink() {
  const { count, ready } = useCart();
  const showBadge = ready && count > 0;

  return (
    <Link
      href="/cart"
      className="relative ml-0.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-charcoal transition hover:bg-warm-wash sm:ml-1"
      aria-label={showBadge ? `Cart, ${count} items` : "Cart"}
    >
      <svg
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M6 6h15l-1.5 9h-12z" />
        <path d="M6 6 5 3H2" />
        <circle cx="9" cy="20" r="1.25" fill="currentColor" stroke="none" />
        <circle cx="18" cy="20" r="1.25" fill="currentColor" stroke="none" />
      </svg>
      {showBadge ? (
        <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-none text-accent-foreground">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
