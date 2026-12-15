import Link from "next/link";
import { ClearCartOnMount } from "@/components/cart/clear-cart-on-mount";
import { AllSalesFinalNotice } from "@/components/legal/all-sales-final-notice";
import { brand } from "@/config/brand";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  order_id?: string;
  token?: string;
  session_id?: string;
}>;

/**
 * Confirmation UI only.
 * Does NOT mark orders paid. That happens via signed Stripe webhooks.
 */
export default async function CheckoutSuccessPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const orderId = sp.order_id;
  const token = sp.token;
  const statusHref =
    orderId && token
      ? `/orders/${orderId}?token=${encodeURIComponent(token)}`
      : orderId
        ? `/orders/${orderId}`
        : "/account";

  return (
    <div className="mx-auto max-w-xl px-4 py-20 text-center sm:px-6">
      <ClearCartOnMount />
      <p className="font-display text-sm font-semibold uppercase tracking-[0.16em] text-accent">
        {brand.name}
      </p>
      <h1 className="mt-3 font-display text-3xl font-semibold text-charcoal sm:text-4xl">
        Thanks — payment submitted
      </h1>
      <p className="mt-4 text-muted">
        We are confirming your payment on our servers. Production starts only
        after that confirmation succeeds — this page never marks an order paid
        by itself.
      </p>
      {orderId ? (
        <p className="mt-4 font-mono text-xs text-soft-gray">Order {orderId}</p>
      ) : null}
      <p className="mt-2 text-sm text-muted">
        Your receipt will come from Stripe when payment succeeds.
      </p>
      <AllSalesFinalNotice compact className="mx-auto mt-6 max-w-md text-left" />
      <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
        <Link
          href={statusHref}
          className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover"
        >
          View order status
        </Link>
        <Link
          href="/account"
          className="rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-charcoal"
        >
          Account
        </Link>
      </div>
    </div>
  );
}
