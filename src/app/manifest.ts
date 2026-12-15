import type { MetadataRoute } from "next";

// "Add to Home Screen" on the phone opens the employee app.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ROQIT HRMS",
    short_name: "ROQIT HRMS",
    start_url: "/m",
    scope: "/",
    display: "standalone",
    background_color: "#fcfcfe",
    theme_color: "#3b4fd0",
    icons: [{ src: "/roqit-logo.png", sizes: "any", type: "image/png" }],
  };
}
