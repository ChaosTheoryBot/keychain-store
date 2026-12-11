"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getPublicSupabaseEnv, resolveSiteOrigin } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { safeRelativePath } from "@/lib/auth/redirect";

export type AuthActionState = {
  error: string | null;
  success: string | null;
};

const notConfigured: AuthActionState = {
  error:
    "Authentication is not configured yet. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY).",
  success: null,
};

async function siteOriginFromRequest(): Promise<string> {
  const h = await headers();
  return resolveSiteOrigin(h.get("origin"));
}

export async function signUp(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!getPublicSupabaseEnv().configured) return notConfigured;

  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || password.length < 8) {
    return {
      error: "Enter a valid email and a password of at least 8 characters.",
      success: null,
    };
  }

  const supabase = await createClient();
  const origin = await siteOriginFromRequest();
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: `${origin}/auth/callback` },
  });

  if (error) return { error: error.message, success: null };
  return {
    error: null,
    success: "Check your email to confirm your account, then sign in.",
  };
}

export async function signIn(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!getPublicSupabaseEnv().configured) return notConfigured;

  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = safeRelativePath(String(formData.get("next") ?? "/account"));

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: error.message, success: null };

  redirect(next);
}

export async function signOut(): Promise<void> {
  if (!getPublicSupabaseEnv().configured) {
    redirect("/");
  }
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}

export async function requestPasswordReset(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!getPublicSupabaseEnv().configured) return notConfigured;

  const email = String(formData.get("email") ?? "").trim();
  if (!email) return { error: "Enter your email address.", success: null };

  const supabase = await createClient();
  const origin = await siteOriginFromRequest();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/callback?next=/reset-password`,
  });
  if (error) return { error: error.message, success: null };
  return {
    error: null,
    success: "If an account exists for that email, a reset link is on the way.",
  };
}

export async function updatePassword(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!getPublicSupabaseEnv().configured) return notConfigured;

  const password = String(formData.get("password") ?? "");
  if (password.length < 8) {
    return {
      error: "Password must be at least 8 characters.",
      success: null,
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message, success: null };
  return { error: null, success: "Password updated. You can continue." };
}
