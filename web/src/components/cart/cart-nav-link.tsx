"use client";

import Link from "next/link";
import { useCart } from "@/components/cart/cart-provider";

export function CartNavLink() {
  const { count, ready } = useCart();
  return (
    <Link
      href="/cart"
      className="rounded-md px-3 py-2 text-muted transition hover:text-charcoal"
    >
      Cart{ready && count > 0 ? ` (${count})` : ""}
    </Link>
  );
}
