import type { Metadata, Viewport } from "next";
import "./globals.css";
import AppShell from "@/components/AppShell";

export const metadata: Metadata = {
  title: "MejaVision AI — Restaurant Floor & Revenue Copilot",
  description:
    "Edge computer vision + agentic AI copilot with human-in-the-loop approval for restaurant table turnover, SLA and revenue operations. Privacy-by-design: video never leaves the browser.",
};

export const viewport: Viewport = {
  themeColor: "#09090b",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
