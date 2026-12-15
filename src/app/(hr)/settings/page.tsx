import { asc, eq } from "drizzle-orm";
import { saveShiftAction, saveUnitAction } from "@/app/actions/hr";
import { db } from "@/db";
import { shifts, type Unit } from "@/db/schema";
import { Card, Field, Flash, PageHeader } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";
import { minutesToHhmm } from "@/lib/time";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function UnitFields({ u }: { u?: Unit }) {
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <Field label="Code">
        <input name="code" defaultValue={u?.code} required maxLength={12} className="input font-mono" />
      </Field>
      <Field label="Name">
        <input name="name" defaultValue={u?.name} required className="input" />
      </Field>
      <Field label="Location" className="sm:col-span-2">
        <input name="location" defaultValue={u?.location} className="input" />
      </Field>
      <Field label="Type">
        <select name="kind" defaultValue={u?.kind ?? "factory"} className="input">
          <option value="factory">Unit (face device)</option>
          <option value="remote">Remote site (phone)</option>
        </select>
      </Field>
      <Field label="Weekly off">
        <select name="weeklyOff" defaultValue={String(u?.weeklyOff ?? 0)} className="input">
          {DAYS.map((d, i) => (
            <option key={d} value={i}>
              {d}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Latitude">
        <input name="lat" defaultValue={u?.lat ?? ""} inputMode="decimal" className="input" />
      </Field>
      <Field label="Longitude">
        <input name="lng" defaultValue={u?.lng ?? ""} inputMode="decimal" className="input" />
      </Field>
      <Field label="Phone check-in radius (m)">
        <input name="radiusM" type="number" min={20} max={5000} defaultValue={u?.radiusM ?? 200} className="input" />
      </Field>
    </div>
  );
}

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  const q = await readParams(searchParams);
  const shiftRows = await db.select().from(shifts).where(eq(shifts.tenantId, ctx.tenantId)).orderBy(asc(shifts.name));
  return (
    <>
      <PageHeader title="Units and shifts" subtitle="Each unit has a location (for phone check-in), a weekly off and a shift." />
      <Flash ok={q("ok")} err={q("err")} />
      <div className="space-y-4">
        {ctx.units.map((u) => (
          <Card key={u.id} title={`${u.name} · ${u.location}`}>
            <form action={saveUnitAction} className="space-y-3">
              <input type="hidden" name="id" value={u.id} />
              <UnitFields u={u} />
              <button className="btn-primary">Save unit</button>
            </form>
            {shiftRows
              .filter((s) => s.unitId === u.id)
              .map((s) => (
                <form key={s.id} action={saveShiftAction} className="mt-4 flex flex-wrap items-end gap-3 border-t border-border pt-4">
                  <input type="hidden" name="id" value={s.id} />
                  <Field label="Shift name">
                    <input name="name" defaultValue={s.name} className="input w-40" />
                  </Field>
                  <Field label="Starts">
                    <input name="start" type="time" defaultValue={minutesToHhmm(s.startMin)} required className="input" />
                  </Field>
                  <Field label="Ends">
                    <input name="end" type="time" defaultValue={minutesToHhmm(s.endMin)} required className="input" />
                  </Field>
                  <button className="btn">Save shift</button>
                </form>
              ))}
          </Card>
        ))}
        <Card title="Add a unit or site">
          <form action={saveUnitAction} className="space-y-3">
            <UnitFields />
            <button className="btn-primary">Add unit</button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">A new unit gets a General shift, 09:00–17:30. Change it after adding.</p>
        </Card>
      </div>
    </>
  );
}
