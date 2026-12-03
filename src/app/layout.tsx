import type { Metadata, Viewport } from "next";
import "./globals.css";
import { TabBar } from "@/components/TabBar";
import { PersistOnce } from "@/components/PersistOnce";

export const metadata: Metadata = {
  title: "Swole",
  description: "Offline-first workout tracker",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Swole", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0a0a0a",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh">
        <PersistOnce />
        <main className="mx-auto max-w-2xl px-4 pt-6 pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+1.5rem)]">
          {children}
        </main>
        <TabBar />
      </body>
    </html>
  );
}
