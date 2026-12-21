"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ThemeToggle } from "@/components/theme/theme-toggle";

type Props = {
  signedIn: boolean;
  owner?: boolean;
};

export function SiteSettings({ signedIn, owner = false }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-label="Settings"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-11 w-11 items-center justify-center rounded-full text-charcoal transition hover:bg-warm-wash"
      >
        <svg
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9c.3.6.9 1 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
        </svg>
      </button>
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Settings"
          className="absolute right-0 z-50 mt-2 w-56 rounded-2xl border border-border bg-background-elevated p-3 shadow-lg"
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-soft-gray">
            Appearance
          </p>
          <div className="mt-2">
            <ThemeToggle />
          </div>
          <div className="mt-3 border-t border-border pt-3">
            {signedIn ? (
              <Link
                href="/account"
                className="inline-flex min-h-11 w-full items-center rounded-md px-2 text-sm font-medium text-charcoal hover:bg-warm-wash"
                onClick={() => setOpen(false)}
              >
                Account
              </Link>
            ) : (
              <Link
                href="/login"
                className="inline-flex min-h-11 w-full items-center rounded-md px-2 text-sm font-medium text-charcoal hover:bg-warm-wash"
                onClick={() => setOpen(false)}
              >
                Sign in
              </Link>
            )}
            {signedIn && owner ? (
              <Link
                href="/admin"
                className="inline-flex min-h-11 w-full items-center rounded-md px-2 text-sm font-medium text-charcoal hover:bg-warm-wash"
                onClick={() => setOpen(false)}
              >
                Admin
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
