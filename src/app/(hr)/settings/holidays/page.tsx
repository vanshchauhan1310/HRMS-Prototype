import { and, asc, eq, gte } from "drizzle-orm";
import { addHolidayAction, deleteHolidayAction } from "@/app/actions/hr";
import { db } from "@/db";
import { holidays } from "@/db/schema";
import { Card, Empty, Field, Flash, PageHeader } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";
import { addDays, dateLabel } from "@/lib/time";

export default async function HolidaysPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  const q = await readParams(searchParams);
  const rows = await db
    .select()
    .from(holidays)
    .where(and(eq(holidays.tenantId, ctx.tenantId), gte(holidays.date, addDays(ctx.today, -120))))
    .orderBy(asc(holidays.date));
  const unitName = new Map(ctx.units.map((u) => [u.id, u.name]));
  return (
    <>
      <PageHeader title="Holidays" subtitle="A holiday with no punch shows as H, not Absent. Someone who works on it shows as Present." />
      <Flash ok={q("ok")} err={q("err")} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Holidays" className="lg:col-span-2">
          {rows.length === 0 ? (
            <Empty>No holidays.</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Name</th>
                  <th>Units</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((h) => (
                  <tr key={h.id} className={h.date < ctx.today ? "text-muted-foreground" : ""}>
                    <td className="whitespace-nowrap">{dateLabel(h.date)}</td>
                    <td className="font-bold">{h.name}</td>
                    <td>{h.unitId ? unitName.get(h.unitId) : "All units"}</td>
                    <td className="text-right">
                      <form action={deleteHolidayAction}>
                        <input type="hidden" name="id" value={h.id} />
                        <button className="btn-danger py-1 text-xs">Remove</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Add a holiday">
          <form action={addHolidayAction} className="space-y-3">
            <Field label="Date">
              <input type="date" name="date" required className="input" />
            </Field>
            <Field label="Name">
              <input name="name" required placeholder="e.g. Sankranti" className="input" />
            </Field>
            <Field label="For">
              <select name="unitId" defaultValue="" className="input">
                <option value="">All units</option>
                {ctx.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} only
                  </option>
                ))}
              </select>
            </Field>
            <button className="btn-primary">Add holiday</button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">A locked month doesn&apos;t change when you add a holiday in it. Reopen the month first.</p>
        </Card>
      </div>
    </>
  );
}
