import { OrderStatusClient } from "@/components/orders/order-status-client";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string }> };

export default async function OrderStatusPage({ params, searchParams }: Params) {
  const { id } = await params;
  const sp = await searchParams;
  return <OrderStatusClient orderId={id} token={sp.token ?? null} />;
}
