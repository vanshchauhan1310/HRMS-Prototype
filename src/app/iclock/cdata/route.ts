// ADMS cloud push from face devices (src/lib/devices.ts explains the protocol).
import { db } from "@/db";
import { checkDevice, handshakeText, ingestAttlog, noteHandshake } from "@/lib/devices";

export const dynamic = "force-dynamic";

const text = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });

/** Handshake: the device asks for its push options. */
export async function GET(req: Request) {
  const sn = new URL(req.url).searchParams.get("SN") ?? "";
  const dev = await checkDevice(db, sn);
  if (!dev.ok) return text("Device not registered\n", dev.reason === "unknown" ? 404 : 403);
  await noteHandshake(db, dev.device);
  return text(handshakeText(dev.device.serial));
}

/** Data: attendance logs (table=ATTLOG). Other tables (OPERLOG, user lists …) are acknowledged and ignored. */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const dev = await checkDevice(db, url.searchParams.get("SN") ?? "");
  if (!dev.ok) return text("Device not registered\n", dev.reason === "unknown" ? 404 : 403);
  const body = (await req.text()).slice(0, 1_000_000);
  if ((url.searchParams.get("table") ?? "").toUpperCase() !== "ATTLOG") return text("OK\n");
  const r = await ingestAttlog(db, dev.device, body);
  // The device deletes what we acknowledge, so rejected lines are acknowledged too: they are kept in device_events.
  return text(`OK: ${r.accepted + r.rejected}\n`);
}
