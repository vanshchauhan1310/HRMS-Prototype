import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { employees } from "@/db/schema";
import { FilterBar, UnitSelect } from "@/components/filters";
import { LeaveCode } from "@/components/leave-table";
import { Empty, Flash, PageHeader, Person } from "@/components/ui";
import { loadCompOff } from "@/lib/compoff";
import { leaveYearLabel, leaveYearRange, loadLeaveBook } from "@/lib/leave";
import { readParams, type SearchParams } from "@/lib/params";
import { canSeeUnit } from "@/lib/scope";
import { requireHrFeature } from "@/lib/session";

const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace(/0$/, ""));

export default async function LeaveBalancesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHrFeature("leave");
  const q = await readParams(searchParams);
  if (ctx.units.length === 0) return <Empty>You have no unit yet. Ask an HR Admin.</Empty>;
  const unitId = canSeeUnit(ctx.allowed, q("unit")) ? q("unit")! : ctx.units[0].id;
  const unit = ctx.units.find((u) => u.id === unitId)!;
  const emps = await db
    .select()
    .from(employees)
    .where(and(eq(employees.tenantId, ctx.tenantId), inArray(employees.unitId, [unitId]), eq(employees.active, true)))
    .orderBy(asc(employees.code));
  const book = await loadLeaveBook(db, ctx.tenantId, emps, ctx.today);
  const shown = emps.filter((e) => book.rows.has(e.id));
  const types = book.types.filter((t) => shown.some((e) => book.rows.get(e.id)!.some((r) => r.type.id === t.id)));
  const range = leaveYearRange(book.year, book.startMonth);
  const compOff = await loadCompOff(db, ctx.tenantId, shown, ctx.features);
  const showCo = compOff.size > 0;

  return (
    <>
      <PageHeader
        title="Leave balances"
        subtitle={`${unit.name} · leave year ${leaveYearLabel(book.year, book.startMonth)} (${range.from} to ${range.to}) · as of today`}
      />
      <Flash ok={q("ok")} err={q("err")} />
      <FilterBar>
        <UnitSelect units={ctx.units} value={unitId} />
      </FilterBar>
      {shown.length === 0 ? (
        <Empty>Nobody in this unit has leave types. Check Settings → Categories and Leave types.</Empty>
      ) : (
        <div className="card rise overflow-x-auto p-2">
          <table className="table">
            <thead>
              <tr>
                <th>Employee</th>
                {types.map((t) => (
                  <th key={t.id} className="text-right" title={t.name}>
                    <span className="inline-flex items-center gap-1.5">
                      <LeaveCode code={t.code} /> balance
                    </span>
                  </th>
                ))}
                {showCo ? (
                  <th className="text-right" title="Comp-off: earned for weekly offs and holidays worked, minus days taken">
                    <span className="inline-flex items-center gap-1.5">
                      <LeaveCode code="CO" /> balance
                    </span>
                  </th>
                ) : null}
                <th className="text-right">Pending</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => {
                const rows = book.rows.get(e.id)!;
                const co = compOff.get(e.id);
                const pending = rows.reduce((s, r) => s + r.pending, 0) + (co?.pending ?? 0);
                return (
                  <tr key={e.id}>
                    <td>
                      <Person name={e.name} code={e.code} href={`/employees/${e.id}`} size={28} />
                    </td>
                    {types.map((t) => {
                      const r = rows.find((x) => x.type.id === t.id);
                      return (
                        <td key={t.id} className={`num text-right ${r && r.tracked && r.balance <= 0 ? "font-semibold text-status-danger" : r && r.tracked ? "font-medium" : "text-muted-foreground"}`} title={r ? `taken ${n(r.taken)}` : ""}>
                          {!r ? "—" : r.tracked ? n(r.balance) : `${n(r.taken)} taken`}
                        </td>
                      );
                    })}
                    {showCo ? (
                      <td className={`num text-right ${co && co.balance > 0 ? "font-medium" : "text-muted-foreground"}`} title={co ? `earned ${co.earned}, taken ${co.taken}` : ""}>
                        {co ? n(co.balance) : "—"}
                      </td>
                    ) : null}
                    <td className="text-right">{pending ? <span className="num rounded-full bg-status-warning-soft px-2 py-0.5 text-xs font-semibold text-status-warning">{n(pending)}</span> : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Balance = opening (or last year&apos;s carry-forward) + credited − taken. Weekly offs and holidays inside a leave don&apos;t count. Open an employee for the full breakdown or to set an
        opening balance.
      </p>
    </>
  );
}
