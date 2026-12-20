import { redirect } from "next/navigation";
import { StudioClient } from "@/components/studio/studio-client";
import { guardStudio } from "@/lib/auth/guards";
import { resolveStudioSession } from "@/lib/studio/session";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Design Studio",
};

export default async function StudioPage() {
  const { user, mode } = await resolveStudioSession();
  const guard = guardStudio(user);
  if (!guard.ok) {
    redirect(guard.redirectTo);
  }

  return (
    <StudioClient
      signedIn
      userEmail={
        mode === "dev_only_local"
          ? "DEV_ONLY local session (no Supabase)"
          : (guard.user.email ?? null)
      }
    />
  );
}
