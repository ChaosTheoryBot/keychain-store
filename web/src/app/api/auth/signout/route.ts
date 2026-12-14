import { NextResponse } from "next/server";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

async function signOutAndRedirect(request: Request) {
  const url = new URL(request.url);
  const dest = new URL("/", url.origin);
  if (getPublicSupabaseEnv().configured) {
    try {
      const supabase = await createClient();
      await supabase.auth.signOut();
    } catch {
      // Still redirect home.
    }
  }
  return NextResponse.redirect(dest, { status: 303 });
}

/** Sign-out is POST-only so a cross-site GET cannot clear the session. */
export async function POST(request: Request) {
  return signOutAndRedirect(request);
}

export async function GET() {
  return NextResponse.json(
    { error: "Use POST to sign out", code: "method_not_allowed" },
    { status: 405, headers: { Allow: "POST" } },
  );
}
