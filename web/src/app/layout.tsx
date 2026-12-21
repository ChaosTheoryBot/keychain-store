import type { Metadata } from "next";
import { DM_Sans, Outfit } from "next/font/google";
import { CartProvider } from "@/components/cart/cart-provider";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { brand } from "@/config/brand";
import { getSessionUser } from "@/lib/supabase/server";
import { getPublicSupabaseEnv } from "@/lib/env";
import { THEME_BOOTSTRAP } from "@/lib/theme";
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
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/favicon.png", type: "image/png" },
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  openGraph: {
    title: `${brand.name} — Custom 3D-Printed Keychains`,
    description:
      "Upload your company logo or describe what you want — flat 2D designs printed as custom keychains.",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: brand.name }],
  },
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
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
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
