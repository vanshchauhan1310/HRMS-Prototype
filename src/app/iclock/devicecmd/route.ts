// ADMS: the device reports command results. We send no commands, so there is nothing to record.
export const dynamic = "force-dynamic";

export async function POST() {
  return new Response("OK\n", { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
}
