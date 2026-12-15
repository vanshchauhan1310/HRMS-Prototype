import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import Link from "next/link";
import { uploadPayslipsAction } from "@/app/actions/files";
import { db } from "@/db";
import { employees, payslips } from "@/db/schema";
import { FilterBar, MonthInput, UnitSelect } from "@/components/filters";
import { Card, Empty, Flash, PageHeader } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { canSeeUnit } from "@/lib/scope";
import { requireHrFeature } from "@/lib/session";
import { isMonth, monthLabel, monthOf, shiftMonth } from "@/lib/time";

export default async function PayslipsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHrFeature("payslips");
  const q = await readParams(searchParams);
  const thisMonth = monthOf(ctx.today);
  const m = q("month");
  const month = isMonth(m) && m <= thisMonth ? m : shiftMonth(thisMonth, -1);
  const unit = q("unit");
  const unitIds = unit && unit !== "all" && canSeeUnit(ctx.allowed, unit) ? [unit] : ctx.allowed;
  const payCats = ctx.categories.filter((c) => c.payslips);
  const emps =
    unitIds.length && payCats.length
      ? await db
          .select()
          .from(employees)
          .where(and(eq(employees.tenantId, ctx.tenantId), inArray(employees.unitId, unitIds), inArray(employees.categoryId, payCats.map((c) => c.id)), eq(employees.active, true)))
          .orderBy(asc(employees.code))
      : [];
  const slips = emps.length
    ? await db
        .select()
        .from(payslips)
        .where(and(eq(payslips.tenantId, ctx.tenantId), eq(payslips.month, month), isNull(payslips.replacedAt), inArray(payslips.employeeId, emps.map((e) => e.id))))
    : [];
  const byEmp = new Map(slips.map((p) => [p.employeeId, p]));
  const missing = emps.filter((e) => !byEmp.has(e.id));
  const problems = (q("p") ?? "").split("\n").filter(Boolean);
  const unitName = new Map(ctx.units.map((u) => [u.id, u.name]));

  return (
    <>
      <PageHeader title="Payslips" subtitle={`${monthLabel(month)} · ${slips.length} of ${emps.length} uploaded · for: ${payCats.map((c) => c.name).join(", ") || "no category"}`} />
      <Flash ok={q("ok")} err={q("err")} />
      {problems.length ? (
        <div className="mb-4 rounded-md border border-status-warning/40 bg-status-warning-soft px-3 py-2 text-sm text-status-warning">
          <div className="font-bold">Not uploaded:</div>
          <ul className="mt-1 list-disc pl-5">
            {problems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <FilterBar>
        <UnitSelect units={ctx.units} value={unitIds.length === 1 ? unitIds[0] : "all"} allowAll />
        <MonthInput value={month} max={thisMonth} />
      </FilterBar>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title={`Upload ${monthLabel(month)} payslips`}>
          <form action={uploadPayslipsAction} className="space-y-3">
            <input type="hidden" name="month" value={month} />
            <input type="file" name="files" multiple required accept=".pdf,application/pdf" className="block w-full text-sm" />
            <button className="btn-primary">Upload</button>
          </form>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>One PDF per employee, named by Employee ID: AE1001.pdf.</li>
            <li>Make them in Pagar Book or with your accountant, as now.</li>
            <li>Uploading a month again replaces that employee&apos;s payslip; the old file is kept.</li>
            <li>Up to 5 MB each. For 700 people, upload in batches of about 200.</li>
          </ul>
        </Card>
        <Card title={`Not uploaded yet · ${missing.length}`} className="xl:col-span-2">
          {emps.length === 0 ? (
            <Empty>No employees here get payslips (Settings → Categories).</Empty>
          ) : missing.length === 0 ? (
            <Empty>Everyone has a payslip for {monthLabel(month)}.</Empty>
          ) : (
            <div className="flex flex-wrap gap-2">
              {missing.slice(0, 120).map((e) => (
                <Link key={e.id} href={`/employees/${e.id}`} className="rounded-full border border-border px-2.5 py-1 text-xs hover:bg-accent">
                  <span className="font-mono font-bold">{e.code}</span> {e.name} <span className="text-muted-foreground">· {unitName.get(e.unitId)}</span>
                </Link>
              ))}
              {missing.length > 120 ? <span className="px-2 py-1 text-xs text-muted-foreground">…and {missing.length - 120} more</span> : null}
            </div>
          )}
        </Card>
      </div>
      {slips.length ? (
        <div className="card mt-4 overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Unit</th>
                <th>File</th>
                <th>Uploaded</th>
              </tr>
            </thead>
            <tbody>
              {emps
                .filter((e) => byEmp.has(e.id))
                .map((e) => {
                  const p = byEmp.get(e.id)!;
                  return (
                    <tr key={e.id}>
                      <td className="font-mono text-xs">{e.code}</td>
                      <td>{e.name}</td>
                      <td>{unitName.get(e.unitId)}</td>
                      <td>
                        <a className="link" href={`/api/files/payslip/${p.id}`} target="_blank" rel="noreferrer">
                          {p.fileName}
                        </a>
                      </td>
                      <td className="text-xs">{p.uploadedAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
