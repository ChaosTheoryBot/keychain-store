import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getPublicSupabaseEnv, resolveSiteOrigin } from "@/lib/env";
import { safeRelativePath } from "@/lib/auth/redirect";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const safeNext = safeRelativePath(searchParams.get("next"));
  // Prefer configured SITE_URL / browser Origin over request.url host
  // (Cursor Apps rewrites Host; Origin carries the public preview URL).
  const origin = resolveSiteOrigin(request.headers.get("origin"));

  if (!getPublicSupabaseEnv().configured) {
    return NextResponse.redirect(`${origin}/login`);
  }

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${safeNext}`);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback`);
}
