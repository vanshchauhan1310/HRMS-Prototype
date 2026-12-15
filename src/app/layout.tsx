import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./globals.css";

export const metadata: Metadata = {
  title: "ROQIT HRMS",
  description: "Attendance and HR for your units and sites",
  icons: { icon: "/roqit-logo.png", apple: "/roqit-logo.png" },
};

export const viewport: Viewport = { themeColor: "#2b2f6b", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
