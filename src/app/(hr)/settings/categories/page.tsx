import { and, eq, sql } from "drizzle-orm";
import { deleteCategoryAction, saveCategoryAction } from "@/app/actions/config";
import { db } from "@/db";
import { employees, type Category } from "@/db/schema";
import { Card, Field, Flash, PageHeader } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";

function Flags({ c, f }: { c?: Category; f: { overtime: boolean; payslips: boolean; documents: boolean; leave: boolean } }) {
  const box = (name: keyof Pick<Category, "earnsOt" | "payslips" | "documents" | "leave">, label: string, on: boolean) => (
    <label className={`flex items-center gap-2 ${on ? "" : "text-muted-foreground"}`}>
      <input type="checkbox" name={name} defaultChecked={c?.[name] ?? false} />
      {label}
      {on ? "" : " (switch is off)"}
    </label>
  );
  return (
    <div className="grid gap-1.5 text-sm sm:grid-cols-2">
      {box("payslips", "Gets payslips", f.payslips)}
      {box("earnsOt", "Earns overtime", f.overtime)}
      {box("leave", "Has leave balances", f.leave)}
      {box("documents", "Sees own documents on the phone", f.documents)}
    </div>
  );
}

export default async function CategoriesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  const q = await readParams(searchParams);
  const counts = await db
    .select({ categoryId: employees.categoryId, n: sql<number>`count(*)::int` })
    .from(employees)
    .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.active, true)))
    .groupBy(employees.categoryId);
  const count = new Map(counts.map((c) => [c.categoryId, c.n]));
  const f = { overtime: ctx.features.overtime, payslips: ctx.features.payslips, documents: ctx.features["documents.employee-view"], leave: ctx.features.leave };
  return (
    <>
      <PageHeader title="Employee categories" subtitle="What each category may see and get. Every employee is in one category." />
      <Flash ok={q("ok")} err={q("err")} />
      <div className="grid gap-4 lg:grid-cols-2">
        {ctx.categories.map((c) => (
          <Card key={c.id} title={`${c.name} · ${count.get(c.id) ?? 0} employees`}>
            <form action={saveCategoryAction} className="space-y-3">
              <input type="hidden" name="id" value={c.id} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name">
                  <input name="name" defaultValue={c.name} required maxLength={40} className="input" />
                </Field>
                <Field label="Code (for Excel)">
                  <input name="code" defaultValue={c.code} required maxLength={20} className="input font-mono" />
                </Field>
              </div>
              <Flags c={c} f={f} />
              <div className="flex gap-2">
                <button className="btn-primary">Save</button>
              </div>
            </form>
            {!count.get(c.id) ? (
              <form action={deleteCategoryAction} className="mt-2">
                <input type="hidden" name="id" value={c.id} />
                <button className="link text-xs text-status-danger">Remove this category</button>
              </form>
            ) : null}
          </Card>
        ))}
        <Card title="Add a category">
          <form action={saveCategoryAction} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name">
                <input name="name" required maxLength={40} placeholder="e.g. Trainee" className="input" />
              </Field>
              <Field label="Code (for Excel)">
                <input name="code" required maxLength={20} placeholder="trainee" className="input font-mono" />
              </Field>
            </div>
            <Flags f={f} />
            <button className="btn-primary">Add category</button>
          </form>
        </Card>
      </div>
    </>
  );
}
