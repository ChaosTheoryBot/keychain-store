import type { Metadata } from "next";
import { DM_Sans, Outfit } from "next/font/google";
import { CartProvider } from "@/components/cart/cart-provider";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { brand } from "@/config/brand";
import { getSessionUser } from "@/lib/supabase/server";
import { getPublicSupabaseEnv } from "@/lib/env";
import "./globals.css";

// Auth header + cookies must resolve per request (Cloudflare Worker runtime env).
export const dynamic = "force-dynamic";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
});

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: `${brand.name} — Custom 3D-Printed Keychains`,
    template: `%s · ${brand.name}`,
  },
  description:
    "Upload your company logo or describe what you want — flat 2D designs printed as custom keychains.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { configured } = getPublicSupabaseEnv();
  const user = configured ? await getSessionUser() : null;

  return (
    <html
      lang="en"
      className={`${dmSans.variable} ${outfit.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col font-sans">
        <CartProvider>
          <SiteHeader user={user} />
          <main className="flex-1">{children}</main>
          <SiteFooter />
        </CartProvider>
      </body>
    </html>
  );
}
