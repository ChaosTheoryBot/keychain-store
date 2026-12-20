"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createClient } from "@/lib/supabase/client";
import { describeSupabaseNetworkError } from "@/lib/env";

type Field = {
  name: string;
  label: string;
  type: string;
  autoComplete?: string;
  required?: boolean;
};

type AuthResult = {
  error: string | null;
  success: string | null;
  redirectTo?: string;
};

type Props = {
  title: string;
  subtitle?: string;
  fields: Field[];
  submitLabel: string;
  /**
   * Auth mode:
   * - browser: call Supabase from the visitor's browser (preferred on Cursor
   *   Apps — avoids host→Supabase egress and Server Action CSRF).
   * - endpoint: POST to a same-origin /api/auth/* route (legacy / fallback).
   */
  mode?: "browser" | "endpoint";
  /** Required when mode is "endpoint"; ignored for browser mode. */
  endpoint?: string;
  /** browser mode: which Supabase auth call to run. */
  browserAction?: "signup" | "login" | "forgot-password" | "update-password";
  footer?: React.ReactNode;
  hiddenFields?: Record<string, string>;
};

const initial: AuthResult = { error: null, success: null };

async function runBrowserAuth(
  action: NonNullable<Props["browserAction"]>,
  formData: FormData,
): Promise<AuthResult> {
  const supabase = createClient();
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = String(formData.get("next") ?? "/account");
  const origin =
    typeof window !== "undefined" ? window.location.origin : "";

  if (action === "signup") {
    if (!email || password.length < 8) {
      return {
        error: "Enter a valid email and a password of at least 8 characters.",
        success: null,
      };
    }
    const nextPath =
      next.startsWith("/") && !next.startsWith("//") ? next : "/account";
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
      },
    });
    if (error) return { error: error.message, success: null };
    return {
      error: null,
      success: "Check your email to confirm your account, then sign in.",
    };
  }

  if (action === "login") {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) return { error: error.message, success: null };
    const safeNext =
      next.startsWith("/") && !next.startsWith("//") ? next : "/account";
    return { error: null, success: null, redirectTo: safeNext };
  }

  if (action === "forgot-password") {
    if (!email) return { error: "Enter your email address.", success: null };
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${origin}/auth/callback?next=/reset-password`,
    });
    if (error) return { error: error.message, success: null };
    return {
      error: null,
      success: "If an account exists for that email, a reset link is on the way.",
    };
  }

  if (action === "update-password") {
    if (password.length < 8) {
      return {
        error: "Password must be at least 8 characters.",
        success: null,
      };
    }
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return { error: error.message, success: null };
    return { error: null, success: "Password updated. You can continue." };
  }

  return { error: "Unknown auth action.", success: null };
}

export function AuthForm({
  title,
  subtitle,
  fields,
  submitLabel,
  mode = "browser",
  endpoint,
  browserAction = "login",
  footer,
  hiddenFields,
}: Props) {
  const router = useRouter();
  const [state, setState] = useState<AuthResult>(initial);
  const [pending, startTransition] = useTransition();

  function onSubmit(formData: FormData) {
    startTransition(async () => {
      setState(initial);
      try {
        let data: AuthResult;
        if (mode === "browser") {
          data = await runBrowserAuth(browserAction, formData);
        } else {
          if (!endpoint) {
            setState({
              error: "Auth endpoint is not configured.",
              success: null,
            });
            return;
          }
          const res = await fetch(endpoint, {
            method: "POST",
            body: formData,
            credentials: "same-origin",
          });
          data = (await res.json()) as AuthResult;
        }
        if (data.redirectTo) {
          router.push(data.redirectTo);
          router.refresh();
          return;
        }
        setState({
          error: data.error ?? null,
          success: data.success ?? null,
        });
        if (data.success) router.refresh();
      } catch (err) {
        setState({
          error: describeSupabaseNetworkError(err),
          success: null,
        });
      }
    });
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 py-16 sm:px-6">
      <h1 className="font-display text-3xl font-semibold text-charcoal">
        {title}
      </h1>
      {subtitle ? <p className="mt-2 text-muted">{subtitle}</p> : null}

      <form action={onSubmit} className="mt-8 space-y-4">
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
          <p
            className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700"
            role="alert"
          >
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
          className="w-full rounded-full bg-accent px-4 py-3 text-sm font-semibold text-accent-foreground transition hover:bg-accent-hover disabled:opacity-60"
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
