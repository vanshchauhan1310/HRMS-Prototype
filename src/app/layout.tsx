import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./globals.css";

export const metadata: Metadata = {
  title: "ROQIT HRMS",
  description: "Attendance and HR for your units and sites",
  // The favicon stays the logo; the home-screen icon is a square PNG drawn by src/app/icons/[size] (REQ-023 #4).
  icons: { icon: "/roqit-logo.png", apple: { url: "/icons/180", sizes: "180x180", type: "image/png" } },
  appleWebApp: { capable: true, title: "ROQIT HRMS", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#2b2f6b", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
