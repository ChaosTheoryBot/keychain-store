"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import {
  performPasswordReset,
  performPasswordUpdate,
  performSignIn,
  performSignUp,
  type AuthResult,
} from "@/lib/auth/service";

/** @deprecated Prefer /api/auth/* from AuthForm; kept for any remaining callers. */
export type AuthActionState = AuthResult;

export async function signUp(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const h = await headers();
  return performSignUp(formData, h.get("origin"));
}

export async function signIn(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const result = await performSignIn(formData);
  if (result.redirectTo) redirect(result.redirectTo);
  return result;
}

export async function signOut(): Promise<void> {
  if (!getPublicSupabaseEnv().configured) {
    redirect("/");
  }
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {
    // Still leave the page even if sign-out fails.
  }
  redirect("/");
}

export async function requestPasswordReset(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const h = await headers();
  return performPasswordReset(formData, h.get("origin"));
}

export async function updatePassword(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  return performPasswordUpdate(formData);
}
