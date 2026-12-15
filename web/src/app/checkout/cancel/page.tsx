import Link from "next/link";
import { brand } from "@/config/brand";

export const dynamic = "force-dynamic";

/**
 * Stripe cancel_url landing. Cart lines remain in this browser until success.
 */
export default function CheckoutCancelPage() {
  return (
    <div className="mx-auto max-w-xl px-4 py-20 text-center sm:px-6">
      <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
        {brand.name}
      </p>
      <h1 className="mt-3 font-display text-3xl font-semibold text-charcoal sm:text-4xl">
        Checkout canceled
      </h1>
      <p className="mt-4 text-muted">
        No charge was made. Your cart is still in this browser — you can review
        lines and try again when you are ready.
      </p>
      <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/cart?canceled=1"
          className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover"
        >
          Back to cart
        </Link>
        <Link
          href="/"
          className="rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-charcoal"
        >
          Home
        </Link>
      </div>
    </div>
  );
}
