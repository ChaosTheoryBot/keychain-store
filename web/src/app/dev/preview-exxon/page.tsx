"use client";

/**
 * Dev / branch-preview harness: real KeychainPreview with manufacturable Exxon fixture.
 * No auth / OpenAI required — exercises the same 3D mesh + silhouette path as Studio.
 */
import dynamic from "next/dynamic";
import { useMemo } from "react";

const KeychainPreview = dynamic(
  () =>
    import("@/components/preview/keychain-preview").then((m) => m.KeychainPreview),
  { ssr: false },
);

export default function PreviewExxonPage() {
  const artworkUrl = useMemo(() => "/dev-fixtures/exxon-manufacturable.png", []);
  const colors = useMemo(
    () => [{ hex: "#DC2626" }, { hex: "#1B2A4A" }, { hex: "#F5F5F0" }],
    [],
  );

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-4 bg-warm-wash px-4 py-8">
      <h1 className="font-display text-2xl font-semibold text-charcoal">
        Branch preview · Exxon manufacturable fixture
      </h1>
      <p className="text-sm text-muted">
        Same <code>KeychainPreview</code> / <code>KeychainMesh</code> path as Studio
        after approve. Expect smooth round rim + white lettering on red (not solid
        red, not polygon flats).
      </p>
      <KeychainPreview
        colors={colors}
        artworkUrl={artworkUrl}
        widthMm={60}
        heightMm={60}
        className="mx-auto w-full max-w-md"
      />
    </main>
  );
}
