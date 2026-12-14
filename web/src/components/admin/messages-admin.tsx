"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export type MessageRow = {
  id: string;
  order_id: string | null;
  email: string | null;
  subject: string;
  body: string;
  status: string;
  owner_reply: string | null;
  created_at: string;
};

export function MessagesAdmin({ initial }: { initial: MessageRow[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});

  function reply(id: string) {
    const text = replies[id]?.trim();
    if (!text) return;
    setError(null);
    startTransition(async () => {
      const res = await fetch("/api/admin/messages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          ownerReply: text,
          status: "closed",
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Reply failed");
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold">Customer messages</h2>
        <p className="mt-1 text-sm text-muted">
          Owner inbox for order-linked questions. Replies are stored with audit
          logs (email delivery still uses your provider / Stripe receipts).
        </p>
      </div>
      {error ? (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}
      <ul className="space-y-4">
        {initial.map((m) => (
          <li
            key={m.id}
            className="rounded-lg border border-border bg-background-elevated p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-charcoal">{m.subject}</p>
              <span className="text-xs uppercase tracking-wide text-muted">
                {m.status}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted">
              {m.email ?? "no email"}
              {m.order_id ? ` · order ${m.order_id.slice(0, 8)}` : ""} ·{" "}
              {new Date(m.created_at).toLocaleString()}
            </p>
            <p className="mt-3 whitespace-pre-wrap text-sm">{m.body}</p>
            {m.owner_reply ? (
              <p className="mt-3 rounded-md bg-accent-muted/40 px-3 py-2 text-sm">
                Reply: {m.owner_reply}
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                <textarea
                  className="w-full rounded-md border border-border px-3 py-2 text-sm"
                  rows={3}
                  value={replies[m.id] ?? ""}
                  onChange={(e) =>
                    setReplies({ ...replies, [m.id]: e.target.value })
                  }
                  placeholder="Owner reply"
                />
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => reply(m.id)}
                  className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
                >
                  Save reply
                </button>
              </div>
            )}
          </li>
        ))}
        {initial.length === 0 ? (
          <li className="text-sm text-muted">No messages yet.</li>
        ) : null}
      </ul>
    </div>
  );
}
