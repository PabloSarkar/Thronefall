import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nightward — Build by day. Hold the night.",
  description:
    "A co-op tower-defense kingdom game. Fortify your keep by day, repel the horde by night — alone or with friends in a shared room. Built with Next.js.",
};

export const viewport: Viewport = {
  themeColor: "#0a0e1f",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
