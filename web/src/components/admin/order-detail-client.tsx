"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  classifyProductionFile,
  type DownloadKind,
} from "@/lib/admin/downloads";
import { isTestOrderRow } from "@/lib/admin/test-orders";
import {
  jobStatusLabel,
  type ManufacturingJobStatus,
} from "@/lib/manufacturing/job-status";
import {
  orderStatusLabel,
  type OrderStatus,
} from "@/lib/orders/status";

type Props = {
  detail: {
    order: Record<string, unknown>;
    items: Array<Record<string, unknown>>;
    jobs: Array<Record<string, unknown>>;
    files: Array<Record<string, unknown>>;
    nfc: Array<Record<string, unknown>>;
    payments: Array<Record<string, unknown>>;
    shipping: Array<Record<string, unknown>>;
    audits: Array<Record<string, unknown>>;
    messages: Array<Record<string, unknown>>;
    artwork?: Array<{
      designId: string;
      bucket: string;
      path: string;
      kind: string;
    }>;
  };
};

function money(cents: number, currency = "usd") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(cents / 100);
}

export function OrderDetailClient({ detail }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [tracking, setTracking] = useState("");
  const [carrier, setCarrier] = useState("");
  const order = detail.order;
  const orderId = String(order.id);
  const isTest = isTestOrderRow({
    is_test: order.is_test as boolean | null | undefined,
    notes: (order.notes as string | null | undefined) ?? null,
  });

  function deleteTestOrder() {
    if (!window.confirm("Delete this TEST order? This cannot be undone.")) {
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await fetch("/api/admin/orders/test", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? `Delete failed (${res.status})`);
        return;
      }
      router.push("/admin/orders");
      router.refresh();
    });
  }

  function runOrderAction(action: string) {
    setError(null);
    startTransition(async () => {
      const res = await fetch(`/api/admin/orders/${orderId}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          trackingNumber: tracking || null,
          carrier: carrier || null,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? `Action failed (${res.status})`);
        return;
      }
      router.refresh();
    });
  }

  function rejectOrder() {
    const status = order.status as OrderStatus;
    const paid = ["paid", "in_production", "shipped"].includes(status);
    const amount = money(
      Number(order.total_cents),
      String(order.currency ?? "usd"),
    );
    const ok = window.confirm(
      paid
        ? `Reject this paid order and refund ${amount} in full? This refund is real money and cannot be undone.`
        : "Reject this unpaid order? No charge or refund will be made.",
    );
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const postReject = (confirmRefund: boolean) =>
        fetch(`/api/admin/orders/${orderId}/reject`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmRefund }),
        });
      let res = await postReject(paid);
      let body = await res.json().catch(() => ({}));
      if (!res.ok && body.code === "confirm_refund_required") {
        const refundOk = window.confirm(
          `This order was paid. Rejecting will refund ${amount} in full. Continue?`,
        );
        if (!refundOk) return;
        res = await postReject(true);
        body = await res.json().catch(() => ({}));
      }
      if (!res.ok) {
        setError(body.error ?? `Could not reject order (${res.status})`);
        return;
      }
      router.refresh();
    });
  }

  function runJobAction(jobId: string, action: string) {
    setError(null);
    startTransition(async () => {
      const res = await fetch(`/api/admin/jobs/${jobId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? `Job action failed (${res.status})`);
        return;
      }
      router.refresh();
    });
  }

  async function downloadFile(bucket: string, path: string) {
    setError(null);
    const res = await fetch("/api/admin/files/signed-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bucket, path }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.signedUrl) {
      setError(body.error ?? "Could not create signed URL");
      return;
    }
    window.open(body.signedUrl as string, "_blank", "noopener,noreferrer");
  }

  async function updateNfc(
    id: string,
    patch: { programmed?: boolean; tested?: boolean },
  ) {
    setError(null);
    startTransition(async () => {
      const res = await fetch(`/api/admin/nfc/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "NFC update failed");
        return;
      }
      router.refresh();
    });
  }

  const filesByKind = (kind: DownloadKind) =>
    detail.files.filter(
      (f) =>
        classifyProductionFile(
          String(f.file_kind),
          String(f.storage_path),
        ) === kind,
    );

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-sm text-muted">Order</p>
          <h2 className="font-display text-2xl font-semibold text-charcoal">
            {orderId.slice(0, 8)}… ·{" "}
            {orderStatusLabel(order.status as OrderStatus)}
            {isTest ? (
              <span className="ml-2 align-middle rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-900">
                TEST
              </span>
            ) : null}
          </h2>
          <p className="mt-2 text-sm text-muted">
            {String(order.email)} ·{" "}
            {money(Number(order.total_cents), String(order.currency ?? "usd"))}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isTest ? (
            <ActionButton disabled={pending} onClick={deleteTestOrder}>
              Delete TEST order
            </ActionButton>
          ) : null}
          <ActionButton
            disabled={pending}
            onClick={() => runOrderAction("approve_for_printing")}
          >
            Approve for printing
          </ActionButton>
          <ActionButton
            disabled={pending}
            onClick={() => runOrderAction("mark_printing")}
          >
            Mark as printing
          </ActionButton>
          <ActionButton
            disabled={pending}
            onClick={() => runOrderAction("mark_completed")}
          >
            Mark completed
          </ActionButton>
          <ActionButton
            disabled={pending}
            onClick={() => runOrderAction("mark_shipped")}
          >
            Mark shipped
          </ActionButton>
          {order.status !== "cancelled" &&
          order.status !== "refunded" &&
          order.status !== "completed" ? (
            <button
              type="button"
              disabled={pending}
              onClick={rejectOrder}
              className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 transition hover:border-red-500 disabled:opacity-50"
            >
              Reject order
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm">
          <span className="text-muted">Carrier (optional)</span>
          <input
            className="mt-1 w-full rounded-md border border-border bg-background-elevated px-3 py-2"
            value={carrier}
            onChange={(e) => setCarrier(e.target.value)}
          />
        </label>
        <label className="text-sm">
          <span className="text-muted">Tracking (optional)</span>
          <input
            className="mt-1 w-full rounded-md border border-border bg-background-elevated px-3 py-2"
            value={tracking}
            onChange={(e) => setTracking(e.target.value)}
          />
        </label>
      </section>

      <section>
        <h3 className="font-display text-lg font-semibold">Customer & shipping</h3>
        <pre className="mt-3 overflow-x-auto rounded-lg border border-border bg-background-elevated p-4 text-xs text-muted">
          {JSON.stringify(order.shipping_address ?? {}, null, 2)}
        </pre>
        {order.notes ? (
          <p className="mt-2 text-sm text-muted">Notes: {String(order.notes)}</p>
        ) : null}
      </section>

      <section>
        <h3 className="font-display text-lg font-semibold">Line items</h3>
        <ul className="mt-3 space-y-3">
          {detail.items.map((item) => (
            <li
              key={String(item.id)}
              className="rounded-lg border border-border bg-background-elevated p-4 text-sm"
            >
              <p className="font-medium">
                Qty {String(item.quantity)} ·{" "}
                {money(Number(item.unit_price_cents))}
              </p>
              <pre className="mt-2 max-h-48 overflow-auto text-xs text-muted">
                {JSON.stringify(item.configuration_snapshot ?? {}, null, 2)}
              </pre>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="font-display text-lg font-semibold">
          Manufacturing jobs
        </h3>
        <ul className="mt-3 space-y-3">
          {detail.jobs.map((job) => (
            <li
              key={String(job.id)}
              className="rounded-lg border border-border bg-background-elevated p-4 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">
                  {String(job.id).slice(0, 8)} ·{" "}
                  {jobStatusLabel(job.status as ManufacturingJobStatus)}
                </p>
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    disabled={pending}
                    onClick={() => runJobAction(String(job.id), "approve")}
                  >
                    Approve
                  </ActionButton>
                  <ActionButton
                    disabled={pending}
                    onClick={() => runJobAction(String(job.id), "retry")}
                  >
                    Retry
                  </ActionButton>
                  <ActionButton
                    disabled={pending}
                    onClick={() => runJobAction(String(job.id), "regenerate")}
                  >
                    Regenerate
                  </ActionButton>
                  <ActionButton
                    disabled={pending}
                    onClick={() => runJobAction(String(job.id), "reject")}
                  >
                    Reject
                  </ActionButton>
                </div>
              </div>
              {job.last_error ? (
                <p className="mt-2 text-xs text-red-700">
                  {String(job.last_error)}
                </p>
              ) : null}
              {job.validation_report ? (
                <pre className="mt-2 max-h-40 overflow-auto text-xs text-muted">
                  {JSON.stringify(job.validation_report, null, 2)}
                </pre>
              ) : null}
            </li>
          ))}
          {detail.jobs.length === 0 ? (
            <li className="text-sm text-muted">No manufacturing jobs yet.</li>
          ) : null}
        </ul>
      </section>

      <section>
        <h3 className="font-display text-lg font-semibold">Downloads</h3>
        <p className="mt-1 text-sm text-muted">
          2D pivot: download the customer design image for MakerWorld. Legacy
          STL/3MF links remain if files exist (archived pipeline).
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {filesByKind("artwork").map((f) => (
            <ActionButton
              key={String(f.id)}
              onClick={() =>
                downloadFile(String(f.storage_bucket), String(f.storage_path))
              }
            >
              Download design image
            </ActionButton>
          ))}
          {filesByKind("preview").map((f) => (
            <ActionButton
              key={String(f.id)}
              onClick={() =>
                downloadFile(String(f.storage_bucket), String(f.storage_path))
              }
            >
              Preview
            </ActionButton>
          ))}
          {filesByKind("stl").map((f) => (
            <ActionButton
              key={String(f.id)}
              onClick={() =>
                downloadFile(String(f.storage_bucket), String(f.storage_path))
              }
            >
              Download STL (archived)
            </ActionButton>
          ))}
          {filesByKind("3mf").map((f) => (
            <ActionButton
              key={String(f.id)}
              onClick={() =>
                downloadFile(String(f.storage_bucket), String(f.storage_path))
              }
            >
              Download 3MF (archived)
            </ActionButton>
          ))}
          {detail.files.length === 0 ? (
            <span className="text-sm text-muted">
              No production files uploaded yet.
            </span>
          ) : null}
        </div>
        <ArtworkDownloads
          items={detail.items}
          artwork={detail.artwork ?? []}
          onDownload={downloadFile}
        />
      </section>

      <section>
        <h3 className="font-display text-lg font-semibold">NFC</h3>
        <p className="mt-1 text-sm text-muted">
          Tracking only — do not claim NFC ready until physically tested.
        </p>
        <ul className="mt-3 space-y-2">
          {detail.nfc.map((n) => (
            <li
              key={String(n.id)}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background-elevated px-4 py-3 text-sm"
            >
              <div>
                <p className="font-medium">
                  {String(n.mount_type)} ·{" "}
                  {n.programmed ? "programmed" : "not programmed"} ·{" "}
                  {n.tested ? "tested" : "untested"}
                </p>
                <p className="text-xs text-muted">{String(n.target_url ?? "")}</p>
              </div>
              <div className="flex gap-2">
                <ActionButton
                  disabled={pending}
                  onClick={() =>
                    updateNfc(String(n.id), { programmed: !n.programmed })
                  }
                >
                  Toggle programmed
                </ActionButton>
                <ActionButton
                  disabled={pending}
                  onClick={() => updateNfc(String(n.id), { tested: !n.tested })}
                >
                  Toggle tested
                </ActionButton>
              </div>
            </li>
          ))}
          {detail.nfc.length === 0 ? (
            <li className="text-sm text-muted">No NFC on this order.</li>
          ) : null}
        </ul>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="font-display text-lg font-semibold">Payments</h3>
          <ul className="mt-3 space-y-2 text-sm">
            {detail.payments.map((p) => (
              <li key={String(p.id)} className="text-muted">
                {String(p.status)} · {money(Number(p.amount_cents))} ·{" "}
                {String(p.provider_payment_id ?? "")}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="font-display text-lg font-semibold">Shipping records</h3>
          <ul className="mt-3 space-y-2 text-sm">
            {detail.shipping.map((s) => (
              <li key={String(s.id)} className="text-muted">
                {String(s.status)} · {String(s.carrier ?? "—")} ·{" "}
                {String(s.tracking_number ?? "—")}
              </li>
            ))}
            {detail.shipping.length === 0 ? (
              <li className="text-muted">None yet.</li>
            ) : null}
          </ul>
        </div>
      </section>

      <section>
        <h3 className="font-display text-lg font-semibold">Audit log</h3>
        <ul className="mt-3 max-h-64 space-y-2 overflow-auto text-xs text-muted">
          {detail.audits.map((a) => (
            <li key={String(a.id)}>
              {new Date(String(a.created_at)).toLocaleString()} ·{" "}
              {String(a.action)}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function ArtworkDownloads({
  items,
  artwork,
  onDownload,
}: {
  items: Array<Record<string, unknown>>;
  artwork: Array<{ bucket: string; path: string; designId: string }>;
  onDownload: (bucket: string, path: string) => void;
}) {
  const snaps = items
    .map((i) => i.configuration_snapshot as Record<string, unknown> | null)
    .filter(Boolean) as Array<Record<string, unknown>>;

  const fromSnap = snaps.flatMap((s) => {
    const bucket = s.artworkBucket ?? s.artwork_bucket;
    const path = s.artworkPath ?? s.artwork_path ?? s.approvedArtworkPath;
    if (bucket && path) {
      return [{ bucket: String(bucket), path: String(path) }];
    }
    return [];
  });
  const refs = [
    ...artwork.map((a) => ({ bucket: a.bucket, path: a.path })),
    ...fromSnap,
  ];
  const unique = Array.from(
    new Map(refs.map((r) => [`${r.bucket}:${r.path}`, r])).values(),
  );

  if (unique.length === 0) {
    return (
      <p className="mt-3 text-sm text-muted">
        Artwork downloads appear when a design has an approved asset or the
        configuration snapshot includes storage paths.
      </p>
    );
  }

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {unique.map((r) => (
        <ActionButton
          key={`${r.bucket}:${r.path}`}
          onClick={() => onDownload(r.bucket, r.path)}
        >
          Download artwork
        </ActionButton>
      ))}
    </div>
  );
}

function ActionButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="rounded-md border border-border bg-background-elevated px-3 py-2 text-sm font-medium text-charcoal transition hover:border-accent hover:text-accent disabled:opacity-50"
    >
      {children}
    </button>
  );
}
