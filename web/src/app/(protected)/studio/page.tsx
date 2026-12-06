import { StudioClient } from "@/components/studio/studio-client";
import { resolveStudioSession } from "@/lib/studio/session";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Design Studio",
};

export default async function StudioPage() {
  const { user, mode } = await resolveStudioSession();

  return (
    <StudioClient
      signedIn={Boolean(user)}
      userEmail={
        mode === "dev_only_local"
          ? "DEV_ONLY local session (no Supabase)"
          : (user?.email ?? null)
      }
    />
  );
}
