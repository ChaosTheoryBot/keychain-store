import Link from "next/link";
import { notFound } from "next/navigation";
import { OrderDetailClient } from "@/components/admin/order-detail-client";
import { loadAdminOrderDetail } from "@/lib/admin/queries";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export default async function AdminOrderDetailPage({ params }: Props) {
  const { id } = await params;
  const supabase = await createClient();
  const detail = await loadAdminOrderDetail(supabase, id);
  if (!detail) notFound();

  return (
    <div>
      <Link
        href="/admin"
        className="text-sm text-accent hover:underline"
      >
        ← Back to overview
      </Link>
      <div className="mt-6">
        <OrderDetailClient detail={detail} />
      </div>
    </div>
  );
}
