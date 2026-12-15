import type { ReactNode } from "react";

export function LegalDoc({
  title,
  updated,
  banner,
  children,
}: {
  title: string;
  updated: string;
  banner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      {banner}
      <h1 className="mt-8 font-display text-3xl font-semibold text-charcoal">
        {title}
      </h1>
      <p className="mt-2 text-sm text-soft-gray">Last updated: {updated}</p>
      <div className="mt-8 space-y-6 text-muted [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-charcoal [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
        {children}
      </div>
    </article>
  );
}

export function LegalDraftBanner({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      {children}
    </p>
  );
}
