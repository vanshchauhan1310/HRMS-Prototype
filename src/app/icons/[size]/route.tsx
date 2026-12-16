// Square home-screen icons for iOS and Android (REQ-023 #4/#5), drawn with Next's own next/og from public/roqit-logo.png
// (281×294, not square). Generated once at build time for each size; no sign-in needed.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { APP_ICONS, appIcon, BRAND_NAVY } from "@/lib/app-icons";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return APP_ICONS.map((i) => ({ size: i.name }));
}

const LOGO_W = 281;
const LOGO_H = 294;

export async function GET(_req: Request, { params }: { params: Promise<{ size: string }> }) {
  const icon = appIcon((await params).size);
  if (!icon) return new Response("Not found", { status: 404 });
  const logo = await readFile(path.join(process.cwd(), "public", "roqit-logo.png"));
  const src = `data:image/png;base64,${logo.toString("base64")}`;
  const tile = Math.round(icon.size * icon.tile);
  const logoH = Math.round(tile * 0.66);
  const logoW = Math.round((logoH * LOGO_W) / LOGO_H);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: BRAND_NAVY }}>
        <div
          style={{
            width: tile,
            height: tile,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#ffffff",
            borderRadius: Math.round(tile * 0.24),
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} width={logoW} height={logoH} alt="" />
        </div>
      </div>
    ),
    { width: icon.size, height: icon.size },
  );
}
