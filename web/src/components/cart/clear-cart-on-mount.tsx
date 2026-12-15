"use client";

import { useEffect } from "react";
import { useCart } from "@/components/cart/cart-provider";

/** Clears local cart after a successful Stripe redirect. */
export function ClearCartOnMount() {
  const { clearCart, ready } = useCart();

  useEffect(() => {
    if (!ready) return;
    clearCart();
  }, [ready, clearCart]);

  return null;
}
