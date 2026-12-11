import {
  MessagesAdmin,
  type MessageRow,
} from "@/components/admin/messages-admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AdminMessagesPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("customer_messages")
    .select(
      "id, order_id, email, subject, body, status, owner_reply, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  return <MessagesAdmin initial={(data ?? []) as MessageRow[]} />;
}
