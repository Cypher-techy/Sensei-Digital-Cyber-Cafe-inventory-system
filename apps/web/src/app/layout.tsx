import type { Metadata, Viewport } from "next";
import { Providers } from "@/components/providers/providers";
import { publicEnv } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Sensei Digital Cyber Cafe",
    template: "%s · Sensei Digital Cyber Cafe",
  },
  description:
    "Inventory, point of sale, cyber services, payments and reporting for Sensei Digital Cyber Cafe, Nairobi.",
  applicationName: "Sensei Digital Cyber Cafe",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/icon-192.png",
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8faf9" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1512" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-KE" suppressHydrationWarning>
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <Providers>
          {children}
          <noscript>
            <div className="p-6 text-center text-sm">
              {publicEnv.appName} needs JavaScript enabled for the point of sale and dashboards.
            </div>
          </noscript>
        </Providers>
      </body>
    </html>
  );
}
