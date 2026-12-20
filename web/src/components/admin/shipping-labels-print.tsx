"use client";

type Label = {
  orderId: string;
  email: string;
  to: Record<string, string>;
  from: Record<string, string>;
  status: string;
};

function block(a: Record<string, string>) {
  const postal = a.postal || a.postal_code || "";
  return [
    a.name,
    a.line1 || a.address1 || "",
    a.line2 || a.address2 || "",
    [a.city, a.state, postal].filter(Boolean).join(", "),
    a.country,
  ]
    .filter(Boolean)
    .join("\n");
}

export function ShippingLabelsPrint({ labels }: { labels: Label[] }) {
  return (
    <div className="shipping-labels-print space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h2 className="font-display text-2xl font-semibold text-charcoal">
            Shipping labels
          </h2>
          <p className="mt-1 text-sm text-muted">
            Print-friendly from/to layout. Set OWNER_SHIP_FROM_* app secrets for
            the return address.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground"
        >
          Print all
        </button>
      </div>

      {labels.length === 0 ? (
        <p className="text-sm text-muted">No paid/shippable orders yet.</p>
      ) : (
        <div className="grid gap-6">
          {labels.map((l) => (
            <article
              key={l.orderId}
              className="shipping-label-card break-inside-avoid rounded-xl border-2 border-dashed p-6"
            >
              <div className="shipping-label-kicker flex justify-between gap-4 text-xs uppercase tracking-wider">
                <span>Order {l.orderId.slice(0, 8)}</span>
                <span>{l.status}</span>
              </div>
              <div className="mt-4 grid gap-6 sm:grid-cols-2">
                <div>
                  <p className="shipping-label-kicker text-[11px] font-semibold uppercase tracking-wider">
                    From
                  </p>
                  <pre className="shipping-label-address mt-2 whitespace-pre-wrap font-sans text-sm leading-relaxed">
                    {block(l.from)}
                  </pre>
                </div>
                <div>
                  <p className="shipping-label-kicker text-[11px] font-semibold uppercase tracking-wider">
                    To
                  </p>
                  <pre className="shipping-label-address mt-2 whitespace-pre-wrap font-sans text-sm leading-relaxed">
                    {block(l.to) || l.email}
                  </pre>
                  <p className="shipping-label-email mt-2 text-xs">{l.email}</p>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
