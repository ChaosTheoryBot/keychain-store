"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { AuthActionState } from "@/lib/auth/actions";

type Field = {
  name: string;
  label: string;
  type: string;
  autoComplete?: string;
  required?: boolean;
};

type Props = {
  title: string;
  subtitle?: string;
  fields: Field[];
  submitLabel: string;
  action: (
    prev: AuthActionState,
    formData: FormData,
  ) => Promise<AuthActionState>;
  footer?: React.ReactNode;
  hiddenFields?: Record<string, string>;
};

const initial: AuthActionState = { error: null, success: null };

export function AuthForm({
  title,
  subtitle,
  fields,
  submitLabel,
  action,
  footer,
  hiddenFields,
}: Props) {
  const [state, formAction, pending] = useActionState(action, initial);

  return (
    <div className="mx-auto w-full max-w-md px-4 py-16 sm:px-6">
      <h1 className="font-display text-3xl font-semibold text-charcoal">
        {title}
      </h1>
      {subtitle ? <p className="mt-2 text-muted">{subtitle}</p> : null}

      <form action={formAction} className="mt-8 space-y-4">
        {hiddenFields
          ? Object.entries(hiddenFields).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))
          : null}
        {fields.map((field) => (
          <label key={field.name} className="block text-sm">
            <span className="font-medium text-charcoal">{field.label}</span>
            <input
              name={field.name}
              type={field.type}
              autoComplete={field.autoComplete}
              required={field.required ?? true}
              className="mt-1.5 w-full rounded-xl border border-border bg-background-elevated px-3 py-2.5 text-charcoal outline-none ring-accent focus:ring-2"
            />
          </label>
        ))}

        {state.error ? (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {state.error}
          </p>
        ) : null}
        {state.success ? (
          <p
            className="rounded-xl bg-accent-muted px-3 py-2 text-sm text-charcoal"
            role="status"
          >
            {state.success}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-full bg-accent px-4 py-3 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:opacity-60"
        >
          {pending ? "Please wait…" : submitLabel}
        </button>
      </form>

      {footer ? <div className="mt-6 text-sm text-muted">{footer}</div> : null}
      <p className="mt-8 text-center text-sm text-muted">
        <Link href="/" className="text-accent hover:underline">
          Back to home
        </Link>
      </p>
    </div>
  );
}
