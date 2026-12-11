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

export async function POST(request: Request) {
  return signOutAndRedirect(request);
}

export async function GET(request: Request) {
  return signOutAndRedirect(request);
}
