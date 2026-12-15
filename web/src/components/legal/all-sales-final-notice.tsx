import Link from "next/link";

type Props = {
  /** Slightly denser layout for checkout success. */
  compact?: boolean;
  className?: string;
};

/**
 * Short, Stripe-review-friendly notice: custom made, all sales final,
 * with a link to the Returns & Refunds policy.
 */
export function AllSalesFinalNotice({ compact = false, className = "" }: Props) {
  return (
    <p
      className={`rounded-xl border border-border bg-warm-wash px-3 py-2 text-sm text-charcoal ${className}`}
      role="note"
    >
      <span className="font-semibold">Custom made, all sales final.</span>{" "}
      {compact
        ? "Items are made to order and non-returnable. "
        : "Every keychain is made to order and non-returnable. Review your design, preview, and NFC URL before paying. "}
      <Link
        href="/refunds"
        className="font-semibold text-accent underline-offset-2 hover:underline"
      >
        Returns &amp; Refunds
      </Link>
    </p>
  );
}
