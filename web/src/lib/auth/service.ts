import { getPublicSupabaseEnv, resolveSiteOrigin } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { safeRelativePath } from "@/lib/auth/redirect";

export type AuthResult = {
  error: string | null;
  success: string | null;
  redirectTo?: string;
};

const notConfigured: AuthResult = {
  error:
    "Authentication is not configured yet. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY).",
  success: null,
};

function siteOrigin(originHeader: string | null): string {
  return resolveSiteOrigin(originHeader);
}

export async function performSignUp(
  formData: FormData,
  originHeader: string | null,
): Promise<AuthResult> {
  try {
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
    const origin = siteOrigin(originHeader);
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
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Sign up failed. Please try again.";
    return { error: message, success: null };
  }
}

export async function performSignIn(
  formData: FormData,
): Promise<AuthResult> {
  try {
    if (!getPublicSupabaseEnv().configured) return notConfigured;

    const email = String(formData.get("email") ?? "").trim();
    const password = String(formData.get("password") ?? "");
    const next = safeRelativePath(String(formData.get("next") ?? "/account"));

    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) return { error: error.message, success: null };

    return { error: null, success: null, redirectTo: next };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Sign in failed. Please try again.";
    return { error: message, success: null };
  }
}

export async function performPasswordReset(
  formData: FormData,
  originHeader: string | null,
): Promise<AuthResult> {
  try {
    if (!getPublicSupabaseEnv().configured) return notConfigured;

    const email = String(formData.get("email") ?? "").trim();
    if (!email) return { error: "Enter your email address.", success: null };

    const supabase = await createClient();
    const origin = siteOrigin(originHeader);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${origin}/auth/callback?next=/reset-password`,
    });
    if (error) return { error: error.message, success: null };
    return {
      error: null,
      success: "If an account exists for that email, a reset link is on the way.",
    };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Password reset failed. Please try again.";
    return { error: message, success: null };
  }
}

export async function performPasswordUpdate(
  formData: FormData,
): Promise<AuthResult> {
  try {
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
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Password update failed. Please try again.";
    return { error: message, success: null };
  }
}
