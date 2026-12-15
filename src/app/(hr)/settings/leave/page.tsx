import { asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { saveLeaveTypeAction } from "@/app/actions/config";
import { db } from "@/db";
import { leaveTypes, type Category, type LeaveType } from "@/db/schema";
import { Card, Field, Flash, PageHeader } from "@/components/ui";
import { leaveYearLabel, leaveYearOf } from "@/lib/leave";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";

function TypeFields({ t, cats }: { t?: LeaveType; cats: Category[] }) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Code">
          <input name="code" defaultValue={t?.code} required maxLength={6} placeholder="PL" className="input font-mono uppercase" />
        </Field>
        <Field label="Name" className="sm:col-span-3">
          <input name="name" defaultValue={t?.name} required maxLength={40} placeholder="Paid / earned leave" className="input" />
        </Field>
        <Field label="Days a year (0 = no balance)">
          <input name="daysPerYear" type="number" step="0.5" min="0" max="365" defaultValue={t?.daysPerYear ?? 0} required className="input" />
        </Field>
        <Field label="Credited">
          <select name="accrual" defaultValue={t?.accrual ?? "yearly"} className="input">
            <option value="yearly">At the start of the year</option>
            <option value="monthly">Monthly (1/12 each month)</option>
          </select>
        </Field>
        <Field label="Carry forward, at most (days)">
          <input name="carryForwardMax" type="number" step="0.5" min="0" max="365" defaultValue={t?.carryForwardMax ?? 0} required className="input" />
        </Field>
        <div className="flex flex-col justify-end gap-1.5 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="paid" defaultChecked={t?.paid ?? true} /> Paid
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="active" defaultChecked={t?.active ?? true} /> In use
          </label>
        </div>
      </div>
      <fieldset className="text-sm">
        <legend className="label">For categories (none ticked = every category with leave)</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {cats.map((c) => (
            <label key={c.id} className={`flex items-center gap-2 ${c.leave ? "" : "text-muted-foreground"}`}>
              <input type="checkbox" name="categoryIds" value={c.id} defaultChecked={t?.categoryIds.includes(c.id) ?? false} />
              {c.name}
              {c.leave ? "" : " (leave off for this category)"}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

export default async function LeaveTypesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  if (!ctx.features.leave) notFound();
  const q = await readParams(searchParams);
  const types = await db.select().from(leaveTypes).where(eq(leaveTypes.tenantId, ctx.tenantId)).orderBy(asc(leaveTypes.sort), asc(leaveTypes.code));
  const sm = ctx.settings.leaveYearStartMonth;
  return (
    <>
      <PageHeader
        title="Leave types"
        subtitle={`Leave year ${leaveYearLabel(leaveYearOf(ctx.today, sm), sm)} starts in ${new Date(2000, sm - 1, 1).toLocaleString("en-IN", { month: "long" })} (Settings → Rules).`}
      />
      <Flash ok={q("ok")} err={q("err")} />
      <div className="space-y-4">
        {types.map((t) => (
          <Card key={t.id} title={`${t.code} · ${t.name}${t.active ? "" : " (not in use)"}`}>
            <form action={saveLeaveTypeAction} className="space-y-3">
              <input type="hidden" name="id" value={t.id} />
              <TypeFields t={t} cats={ctx.categories} />
              <button className="btn-primary">Save</button>
            </form>
          </Card>
        ))}
        <Card title="Add a leave type">
          <form action={saveLeaveTypeAction} className="space-y-3">
            <TypeFields cats={ctx.categories} />
            <button className="btn-primary">Add leave type</button>
          </form>
        </Card>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Changing days a year changes every balance of the current year at once. Weekly offs and holidays inside a leave are never counted.
      </p>
    </>
  );
}
