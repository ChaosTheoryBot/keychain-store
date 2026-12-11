import Link from "next/link";
import type { AdminDashboardData } from "@/lib/admin/queries";
import { jobStatusLabel, type ManufacturingJobStatus } from "@/lib/manufacturing/job-status";
import { orderStatusLabel, type OrderStatus } from "@/lib/orders/status";

function money(cents: number, currency = "usd") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(cents / 100);
}

export function AdminDashboard({ data }: { data: AdminDashboardData }) {
  return (
    <div className="space-y-10">
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Pending designs"
          value={String(data.pendingDesigns)}
          hint="Draft / generating / needs review"
        />
        <Stat
          label="Open messages"
          value={String(data.openMessages)}
          hint="Customer inbox"
        />
        <Stat
          label="Failed jobs"
          value={String(data.jobsByStatus.failed ?? 0)}
          hint="Retry / regenerate / reject"
        />
        <Stat
          label="Ready for approval"
          value={String(data.jobsByStatus.ready_for_manual_approval ?? 0)}
          hint="Not print-ready until you approve"
        />
      </section>

      <section className="grid gap-8 lg:grid-cols-2">
        <StageList
          title="Orders by stage"
          entries={Object.entries(data.ordersByStatus).map(([k, v]) => [
            orderStatusLabel(k as OrderStatus),
            v,
          ])}
        />
        <StageList
          title="Model generation status"
          entries={Object.entries(data.jobsByStatus).map(([k, v]) => [
            jobStatusLabel(k as ManufacturingJobStatus),
            v,
          ])}
        />
      </section>

      <section>
        <SectionTitle
          title="Recent orders"
          subtitle="Paid orders queue manufacturing jobs automatically."
        />
        <div className="mt-4 overflow-x-auto rounded-lg border border-border bg-background-elevated">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-border text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Order</th>
                <th className="px-4 py-3 font-medium">Email</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Total</th>
                <th className="px-4 py-3 font-medium">Created</th>
              </tr>
            </thead>
            <tbody>
              {data.recentOrders.map((o) => (
                <tr key={String(o.id)} className="border-b border-border/70 last:border-0">
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/orders/${o.id}`}
                      className="font-medium text-accent hover:underline"
                    >
                      {String(o.id).slice(0, 8)}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-charcoal">{String(o.email)}</td>
                  <td className="px-4 py-3">
                    {orderStatusLabel(o.status as OrderStatus)}
                  </td>
                  <td className="px-4 py-3">
                    {money(Number(o.total_cents), String(o.currency ?? "usd"))}
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {new Date(String(o.created_at)).toLocaleString()}
                  </td>
                </tr>
              ))}
              {data.recentOrders.length === 0 ? (
                <tr>
                  <td className="px-4 py-6 text-muted" colSpan={5}>
                    No orders yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-8 lg:grid-cols-2">
        <div>
          <SectionTitle
            title="Printing queue"
            subtitle="Jobs awaiting owner approval or already approved."
          />
          <ul className="mt-4 space-y-2">
            {data.printingQueue.map((j) => (
              <li
                key={String(j.id)}
                className="rounded-lg border border-border bg-background-elevated px-4 py-3 text-sm"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium text-charcoal">
                    {String(j.id).slice(0, 8)}
                  </span>
                  <span className="text-muted">
                    {jobStatusLabel(j.status as ManufacturingJobStatus)}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  Item {String(j.order_item_id).slice(0, 8)} · updated{" "}
                  {new Date(String(j.updated_at)).toLocaleString()}
                </p>
              </li>
            ))}
            {data.printingQueue.length === 0 ? (
              <li className="text-sm text-muted">Queue empty.</li>
            ) : null}
          </ul>
        </div>

        <div>
          <SectionTitle
            title="Failed jobs"
            subtitle="Paid orders are retained — retry, regenerate, or reject."
          />
          <ul className="mt-4 space-y-2">
            {data.failedJobs.map((j) => (
              <li
                key={String(j.id)}
                className="rounded-lg border border-border bg-background-elevated px-4 py-3 text-sm"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium text-charcoal">
                    {String(j.id).slice(0, 8)}
                  </span>
                  <span className="text-muted">
                    {String(j.attempts)}/{String(j.max_attempts)} attempts
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-muted">
                  {String(j.last_error ?? "No error detail")}
                </p>
              </li>
            ))}
            {data.failedJobs.length === 0 ? (
              <li className="text-sm text-muted">No failed jobs.</li>
            ) : null}
          </ul>
        </div>
      </section>

      <section className="grid gap-8 lg:grid-cols-2">
        <div>
          <SectionTitle
            title="Print batches"
            subtitle="Created from the order detail or batches API. Plate packing via Phase 3."
          />
          <ul className="mt-4 space-y-2">
            {data.batches.map((b) => (
              <li
                key={String(b.id)}
                className="rounded-lg border border-border bg-background-elevated px-4 py-3 text-sm"
              >
                <div className="flex justify-between gap-3">
                  <span className="font-medium">{String(b.name ?? b.id)}</span>
                  <span className="text-muted">{String(b.status)}</span>
                </div>
              </li>
            ))}
            {data.batches.length === 0 ? (
              <li className="text-sm text-muted">No batches yet.</li>
            ) : null}
          </ul>
        </div>
        <div>
          <SectionTitle
            title="NFC programming / testing"
            subtitle="Do not claim NFC ready until physically tested."
          />
          <ul className="mt-4 space-y-2">
            {data.nfcPending.map((n) => (
              <li
                key={String(n.id)}
                className="rounded-lg border border-border bg-background-elevated px-4 py-3 text-sm"
              >
                <p className="font-medium text-charcoal">
                  {String(n.mount_type)} ·{" "}
                  {n.programmed ? "programmed" : "not programmed"} ·{" "}
                  {n.tested ? "tested" : "not tested"}
                </p>
                <p className="mt-1 truncate text-xs text-muted">
                  {String(n.target_url ?? "")}
                </p>
              </li>
            ))}
            {data.nfcPending.length === 0 ? (
              <li className="text-sm text-muted">No pending NFC work.</li>
            ) : null}
          </ul>
        </div>
      </section>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-background-elevated px-4 py-5">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">
        {label}
      </p>
      <p className="mt-2 font-display text-3xl font-semibold text-charcoal">
        {value}
      </p>
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </div>
  );
}

function StageList({
  title,
  entries,
}: {
  title: string;
  entries: Array<[string, number]>;
}) {
  return (
    <div>
      <SectionTitle title={title} />
      <ul className="mt-4 divide-y divide-border rounded-lg border border-border bg-background-elevated">
        {entries.length === 0 ? (
          <li className="px-4 py-3 text-sm text-muted">None</li>
        ) : (
          entries.map(([label, count]) => (
            <li
              key={label}
              className="flex items-center justify-between px-4 py-3 text-sm"
            >
              <span>{label}</span>
              <span className="font-medium text-charcoal">{count}</span>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

function SectionTitle({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  return (
    <div>
      <h2 className="font-display text-xl font-semibold text-charcoal">{title}</h2>
      {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
    </div>
  );
}
