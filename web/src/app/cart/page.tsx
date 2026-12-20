import { CartClient } from "@/components/cart/cart-client";
import { getStripeEnv } from "@/lib/stripe/config";
import { getPublicSupabaseEnv } from "@/lib/env";
import { isOwnerTestCheckout } from "@/lib/pricing/owner-test-order";
import { getSessionUser } from "@/lib/supabase/server";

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
  const { configured } = getPublicSupabaseEnv();
  const user = configured ? await getSessionUser() : null;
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
