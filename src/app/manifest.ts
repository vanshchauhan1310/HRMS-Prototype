import type { MetadataRoute } from "next";
import { BRAND_NAVY } from "@/lib/app-icons";

// "Add to Home Screen" / install opens the employee app, and the installed app stays on /m:
// links to HR pages open in the browser (REQ-023 #5). Icons are drawn by src/app/icons/[size].
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ROQIT HRMS",
    short_name: "ROQIT HRMS",
    id: "/m",
    start_url: "/m",
    scope: "/m",
    display: "standalone",
    background_color: "#fcfcfe",
    theme_color: BRAND_NAVY,
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
