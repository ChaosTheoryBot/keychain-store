import type { SupabaseClient } from "@supabase/supabase-js";

export type AdminDashboardData = {
  ordersByStatus: Record<string, number>;
  jobsByStatus: Record<string, number>;
  pendingDesigns: number;
  openMessages: number;
  failedJobs: Array<Record<string, unknown>>;
  printingQueue: Array<Record<string, unknown>>;
  recentOrders: Array<Record<string, unknown>>;
  batches: Array<Record<string, unknown>>;
  nfcPending: Array<Record<string, unknown>>;
};

export async function loadAdminDashboard(
  supabase: SupabaseClient,
): Promise<AdminDashboardData> {
  const [
    ordersRes,
    jobsRes,
    designsRes,
    messagesRes,
    failedRes,
    queueRes,
    recentRes,
    batchesRes,
    nfcRes,
  ] = await Promise.all([
    supabase.from("orders").select("status"),
    supabase.from("manufacturing_jobs").select("status"),
    supabase
      .from("designs")
      .select("id", { count: "exact", head: true })
      .in("status", ["draft", "generating", "needs_review"]),
    supabase
      .from("customer_messages")
      .select("id", { count: "exact", head: true })
      .eq("status", "open"),
    supabase
      .from("manufacturing_jobs")
      .select(
        "id, status, last_error, attempts, max_attempts, order_item_id, updated_at, payload",
      )
      .eq("status", "failed")
      .order("updated_at", { ascending: false })
      .limit(25),
    supabase
      .from("manufacturing_jobs")
      .select(
        "id, status, order_item_id, updated_at, payload, completed_at",
      )
      .in("status", [
        "ready_for_manual_approval",
        "validated",
        "approved_for_printing",
        "needs_review",
      ])
      .order("updated_at", { ascending: false })
      .limit(40),
    supabase
      .from("orders")
      .select(
        "id, email, status, total_cents, currency, created_at, shipping_address",
      )
      .order("created_at", { ascending: false })
      .limit(40),
    supabase
      .from("print_batches")
      .select("id, name, status, nozzle_mm, notes, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(20),
    supabase
      .from("nfc_configs")
      .select(
        "id, order_item_id, enabled, target_url, mount_type, programmed, tested, notes",
      )
      .eq("enabled", true)
      .or("programmed.eq.false,tested.eq.false")
      .limit(40),
  ]);

  const ordersByStatus: Record<string, number> = {};
  for (const row of ordersRes.data ?? []) {
    const s = String((row as { status: string }).status);
    ordersByStatus[s] = (ordersByStatus[s] ?? 0) + 1;
  }
  const jobsByStatus: Record<string, number> = {};
  for (const row of jobsRes.data ?? []) {
    const s = String((row as { status: string }).status);
    jobsByStatus[s] = (jobsByStatus[s] ?? 0) + 1;
  }

  return {
    ordersByStatus,
    jobsByStatus,
    pendingDesigns: designsRes.count ?? 0,
    openMessages: messagesRes.count ?? 0,
    failedJobs: (failedRes.data ?? []) as Array<Record<string, unknown>>,
    printingQueue: (queueRes.data ?? []) as Array<Record<string, unknown>>,
    recentOrders: (recentRes.data ?? []) as Array<Record<string, unknown>>,
    batches: (batchesRes.data ?? []) as Array<Record<string, unknown>>,
    nfcPending: (nfcRes.data ?? []) as Array<Record<string, unknown>>,
  };
}

export async function loadAdminOrderDetail(
  supabase: SupabaseClient,
  orderId: string,
) {
  const { data: order, error } = await supabase
    .from("orders")
    .select(
      "id, email, status, currency, subtotal_cents, shipping_cents, tax_cents, total_cents, shipping_address, notes, created_at, updated_at, user_id, public_token, stripe_checkout_session_id, stripe_payment_intent_id, is_test",
    )
    .eq("id", orderId)
    .maybeSingle();

  if (error || !order) return null;

  const { data: items } = await supabase
    .from("order_items")
    .select(
      "id, quantity, unit_price_cents, configuration_snapshot, product_id, design_id, created_at",
    )
    .eq("order_id", orderId);

  const itemIds = (items ?? []).map((i) => i.id);
  let jobs: Array<Record<string, unknown>> = [];
  let files: Array<Record<string, unknown>> = [];
  let nfc: Array<Record<string, unknown>> = [];

  if (itemIds.length > 0) {
    const [jobsRes, nfcRes] = await Promise.all([
      supabase
        .from("manufacturing_jobs")
        .select(
          "id, order_item_id, status, attempts, max_attempts, last_error, payload, result, validation_report, available_at, completed_at, created_at, updated_at, owner_notes",
        )
        .in("order_item_id", itemIds),
      supabase
        .from("nfc_configs")
        .select(
          "id, order_item_id, enabled, target_url, mount_type, programmed, tested, notes",
        )
        .in("order_item_id", itemIds),
    ]);
    jobs = (jobsRes.data ?? []) as Array<Record<string, unknown>>;
    nfc = (nfcRes.data ?? []) as Array<Record<string, unknown>>;
    const jobIds = jobs.map((j) => String(j.id));
    if (jobIds.length > 0) {
      const filesRes = await supabase
        .from("production_files")
        .select(
          "id, manufacturing_job_id, file_kind, storage_bucket, storage_path, is_validated, metadata, created_at",
        )
        .in("manufacturing_job_id", jobIds);
      files = (filesRes.data ?? []) as Array<Record<string, unknown>>;
    }
  }

  const { data: payments } = await supabase
    .from("payments")
    .select(
      "id, status, amount_cents, currency, provider, provider_payment_id, created_at",
    )
    .eq("order_id", orderId);

  const { data: shipping } = await supabase
    .from("shipping_records")
    .select(
      "id, status, carrier, tracking_number, label_url, shipped_at, delivered_at, address_snapshot, created_at",
    )
    .eq("order_id", orderId);

  const { data: audits } = await supabase
    .from("audit_logs")
    .select("id, action, actor_id, entity_type, entity_id, metadata, created_at")
    .eq("entity_id", orderId)
    .order("created_at", { ascending: false })
    .limit(50);

  const { data: messages } = await supabase
    .from("customer_messages")
    .select(
      "id, subject, body, status, email, owner_reply, replied_at, created_at",
    )
    .eq("order_id", orderId)
    .order("created_at", { ascending: false });

  const artwork: Array<{
    designId: string;
    bucket: string;
    path: string;
    kind: string;
  }> = [];
  for (const item of items ?? []) {
    const designId = item.design_id as string | null;
    if (!designId) continue;
    const { data: design } = await supabase
      .from("designs")
      .select("approved_asset_id")
      .eq("id", designId)
      .maybeSingle();
    if (!design?.approved_asset_id) continue;
    const { data: asset } = await supabase
      .from("uploaded_assets")
      .select("storage_bucket, storage_path")
      .eq("id", design.approved_asset_id)
      .maybeSingle();
    if (!asset) continue;
    artwork.push({
      designId,
      bucket: asset.storage_bucket as string,
      path: asset.storage_path as string,
      kind: "artwork",
    });
  }

  return {
    order,
    items: items ?? [],
    jobs,
    files,
    nfc,
    payments: payments ?? [],
    shipping: shipping ?? [],
    audits: audits ?? [],
    messages: messages ?? [],
    artwork,
  };
}
