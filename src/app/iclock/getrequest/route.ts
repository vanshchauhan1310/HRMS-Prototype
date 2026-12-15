// ADMS: the device asks for commands. We send none.
import { db } from "@/db";
import { checkDevice } from "@/lib/devices";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const dev = await checkDevice(db, new URL(req.url).searchParams.get("SN") ?? "");
  return new Response(dev.ok ? "OK\n" : "Device not registered\n", { status: dev.ok ? 200 : 403, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
}
