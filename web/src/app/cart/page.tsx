import { CartClient } from "@/components/cart/cart-client";
import { getStripeEnv } from "@/lib/stripe/config";
import { isOwnerTestCheckout } from "@/lib/pricing/owner-test-order";
import { resolveStudioSession } from "@/lib/studio/session";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  canceled?: string;
}>;

export default async function CartPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const { user } = await resolveStudioSession();
  const stripe = getStripeEnv();

  return (
    <CartClient
      signedIn={Boolean(user)}
      userEmail={user?.email ?? null}
      ownerTest={isOwnerTestCheckout(user?.role)}
      stripeConfigured={stripe.configured}
      canceled={Boolean(sp.canceled)}
    />
  );
}
