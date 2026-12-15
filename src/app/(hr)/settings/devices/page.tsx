import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { saveDeviceAction } from "@/app/actions/config";
import { db } from "@/db";
import { Card, Empty, Field, Flash, PageHeader } from "@/components/ui";
import { recentDeviceEvents, tenantDevices } from "@/lib/devices";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";
import { requestHost } from "@/lib/tenant-host";

const when = (d: Date | null) => (d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "never");
const KIND: Record<string, string> = { handshake: "Connected", punches: "Punches", rejected: "Some refused", "switched-off": "Switched off" };

export default async function DevicesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  if (!ctx.features.devices) notFound();
  const q = await readParams(searchParams);
  const list = await tenantDevices(db, ctx.tenantId);
  const events = await recentDeviceEvents(db, ctx.tenantId);
  const host = requestHost(await headers()) || "hrms.example";
  return (
    <>
      <PageHeader title="Face devices" subtitle="Each device's serial number is linked to its unit. Punches from an unknown serial are refused." />
      <Flash ok={q("ok")} err={q("err")} />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          {list.length === 0 ? <Empty>No devices yet.</Empty> : null}
          {list.map(({ d, unitName }) => (
            <Card key={d.id} title={`${d.name || d.serial} · ${unitName}${d.active ? "" : " (inactive)"}`}>
              <p className="mb-3 text-xs text-muted-foreground">Last heard from: {when(d.lastSeenAt)}</p>
              <form action={saveDeviceAction} className="grid gap-3 sm:grid-cols-4 sm:items-end">
                <input type="hidden" name="id" value={d.id} />
                <Field label="Serial number">
                  <input name="serial" defaultValue={d.serial} required className="input font-mono" />
                </Field>
                <Field label="Name">
                  <input name="name" defaultValue={d.name} className="input" />
                </Field>
                <Field label="Unit">
                  <select name="unitId" defaultValue={d.unitId} className="input">
                    {ctx.units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="active" defaultChecked={d.active} /> Active
                  </label>
                  <button className="btn-primary">Save</button>
                </div>
              </form>
            </Card>
          ))}
          <Card title="Add a device">
            <form action={saveDeviceAction} className="grid gap-3 sm:grid-cols-4 sm:items-end">
              <Field label="Serial number">
                <input name="serial" required placeholder="As printed on the device" className="input font-mono" />
              </Field>
              <Field label="Name">
                <input name="name" placeholder="e.g. Main gate" className="input" />
              </Field>
              <Field label="Unit">
                <select name="unitId" className="input">
                  {ctx.units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </Field>
              <div>
                <input type="hidden" name="active" value="on" />
                <button className="btn-primary">Add device</button>
              </div>
            </form>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Setting up a device">
            <ol className="list-decimal space-y-1.5 pl-5 text-sm">
              <li>
                On the device: Comm. → Cloud server (ADMS). Server address <span className="font-mono font-bold">{host.split(":")[0]}</span>, port{" "}
                <span className="font-mono font-bold">{host.split(":")[1] ?? "443"}</span>.
              </li>
              <li>Add the device here with its serial number.</li>
              <li>Enrol each employee on the device with their Employee ID as the user number.</li>
              <li>Punch once and check that &quot;Last heard from&quot; changes.</li>
            </ol>
          </Card>
          <Card title="Recent messages">
            {events.length === 0 ? (
              <Empty>Nothing yet.</Empty>
            ) : (
              <ul className="space-y-2 text-xs">
                {events.map((e) => (
                  <li key={e.id}>
                    <span className="font-bold">{KIND[e.kind] ?? e.kind}</span> · <span className="font-mono">{e.serial}</span> · {when(e.at)}
                    {e.accepted || e.rejected ? ` · ${e.accepted} taken, ${e.rejected} refused` : ""}
                    {e.detail ? <div className="whitespace-pre-line text-muted-foreground">{e.detail}</div> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
