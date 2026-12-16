import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import { APP_ICONS, appIcon, BRAND_NAVY, tileReach } from "./app-icons";

describe("app icons (REQ-023 #4/#5)", () => {
  it("serves a 180 apple icon and the manifest's 192, 512 and maskable 512", () => {
    expect(appIcon("180")?.size).toBe(180);
    expect(appIcon("192")).toMatchObject({ size: 192, purpose: "any" });
    expect(appIcon("512")).toMatchObject({ size: 512, purpose: "any" });
    expect(appIcon("maskable-512")).toMatchObject({ size: 512, purpose: "maskable" });
    expect(appIcon("999")).toBeNull();
  });

  it("keeps the maskable logo tile inside the central 80% safe zone", () => {
    for (const i of APP_ICONS.filter((x) => x.purpose === "maskable")) expect(tileReach(i.tile)).toBeLessThanOrEqual(0.4);
  });
});

describe("manifest (REQ-023 #5)", () => {
  const m = manifest();
  it("installs the employee app and stays on /m", () => {
    expect(m).toMatchObject({ id: "/m", start_url: "/m", scope: "/m", display: "standalone", background_color: "#fcfcfe", theme_color: BRAND_NAVY });
  });

  it("lists only generated icons, each with its real size and purpose", () => {
    const icons = m.icons ?? [];
    expect(icons.some((i) => i.src === "/roqit-logo.png")).toBe(false);
    for (const i of icons) {
      const spec = appIcon(i.src.replace("/icons/", ""));
      expect(spec, i.src).not.toBeNull();
      expect(i.sizes).toBe(`${spec!.size}x${spec!.size}`);
      expect(i.purpose).toBe(spec!.purpose);
      expect(i.type).toBe("image/png");
    }
    expect(icons.map((i) => `${i.sizes} ${i.purpose}`).sort()).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
  });
});
