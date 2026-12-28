import type { Metadata, Viewport } from "next";
import "./globals.css";
import { TabBar } from "@/components/TabBar";
import { PersistOnce } from "@/components/PersistOnce";
import { ResumeBanner } from "@/components/ResumeBanner";
import { RegisterSW } from "@/components/RegisterSW";
import { RestTimerBar } from "@/components/RestTimerBar";
import { ACCENT_INIT_SCRIPT } from "@/lib/theme";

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
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: ACCENT_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh">
        <PersistOnce />
        <RegisterSW />
        <main className="mx-auto max-w-2xl pt-[calc(env(safe-area-inset-top)+1.5rem)] pr-[calc(env(safe-area-inset-right)+1rem)] pl-[calc(env(safe-area-inset-left)+1rem)] pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+1.5rem)]">
          <ResumeBanner />
          {children}
        </main>
        <RestTimerBar />
        <TabBar />
      </body>
    </html>
  );
}
