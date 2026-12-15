import Link from "next/link";
import { db } from "@/db";
import { FilterBar, MonthInput, UnitSelect } from "@/components/filters";
import { Empty, Flash, PageHeader } from "@/components/ui";
import { loadSheet, totalsOf } from "@/lib/attendance";
import { qs, readParams, type SearchParams } from "@/lib/params";
import { canSeeUnit } from "@/lib/scope";
import { requireHrFeature } from "@/lib/session";
import { dayName, duration, hoursDecimal, isMonth, monthDays, monthLabel, monthOf, shiftMonth } from "@/lib/time";

export default async function OvertimePage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHrFeature("overtime");
  const q = await readParams(searchParams);
  if (ctx.units.length === 0) return <Empty>You have no unit yet. Ask an HR Admin.</Empty>;
  const unitId = canSeeUnit(ctx.allowed, q("unit")) ? q("unit")! : ctx.units[0].id;
  const unit = ctx.units.find((u) => u.id === unitId)!;
  const thisMonth = monthOf(ctx.today);
  const m = q("month");
  const month = isMonth(m) && m <= thisMonth ? m : thisMonth;
  const days = monthDays(month);
  const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds: [unitId], from: days[0], to: days[days.length - 1], today: ctx.today });
  const ot = sheet.employees.filter((e) => sheet.otCategoryIds.has(e.categoryId));
  const otNames = ctx.categories.filter((c) => sheet.otCategoryIds.has(c.id)).map((c) => c.name).join(", ") || "none";
  const rows = ot.map((e) => ({ e, row: sheet.cells.get(e.id)!, t: totalsOf(sheet.cells.get(e.id)) }));
  const total = rows.reduce((s, r) => s + r.t.otMin, 0);
  const dayTotals = days.map((d) => rows.reduce((s, r) => s + (r.row.get(d)?.otMin ?? 0), 0));

  return (
    <>
      <PageHeader
        title="Overtime"
        subtitle={`${unit.name} · ${monthLabel(month)} · ${ot.length} employees who earn OT · ${duration(total)} in all`}
        actions={
          <>
            <Link className="btn" href={`/overtime${qs({ unit: unitId, month: shiftMonth(month, -1) })}`}>
              ‹ {monthLabel(shiftMonth(month, -1))}
            </Link>
            {month < thisMonth ? (
              <Link className="btn" href={`/overtime${qs({ unit: unitId, month: shiftMonth(month, 1) })}`}>
                {monthLabel(shiftMonth(month, 1))} ›
              </Link>
            ) : null}
            <a className="btn" href={`/api/export/overtime${qs({ unit: unitId, month })}`}>
              Download Excel
            </a>
          </>
        }
      />
      <Flash ok={q("ok")} err={q("err")} />
      <FilterBar>
        <UnitSelect units={ctx.units} value={unitId} />
        <MonthInput value={month} max={thisMonth} />
      </FilterBar>
      <p className="mb-3 text-xs text-muted-foreground">
        OT = worked hours minus shift hours, counted from {ctx.settings.otMinMinutes} minutes in {ctx.settings.otStepMinutes}-minute steps (Settings → Rules). Only these
        categories earn OT: {otNames}. A day with a missing punch has no OT until it is fixed. Hours below are decimals (1.5 = 1h 30m).
      </p>
      {rows.length === 0 ? (
        <Empty>No employees who earn OT in this unit.</Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-max min-w-full border-collapse text-xs">
            <thead>
              <tr className="bg-muted text-muted-foreground">
                <th className="sticky left-0 z-10 bg-muted px-2 py-2 text-left font-bold">Employee</th>
                {days.map((d) => (
                  <th key={d} className="w-9 px-0.5 py-1 text-center font-bold">
                    <div>{Number(d.slice(8))}</div>
                    <div className="font-normal">{dayName(d).slice(0, 2)}</div>
                  </th>
                ))}
                <th className="px-2 py-2 text-right font-bold">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ e, row, t }) => (
                <tr key={e.id} className="border-t border-border">
                  <td className="sticky left-0 z-10 whitespace-nowrap bg-card px-2 py-1.5">
                    <span className="font-bold">{e.name}</span> <span className="text-muted-foreground">{e.code}</span>
                  </td>
                  {days.map((d) => {
                    const c = row.get(d)!;
                    return (
                      <td key={d} className={`text-center ${c.otMin ? "font-bold" : "text-muted-foreground"}`}>
                        {c.blank ? "" : c.missingPunch ? <span className="text-status-danger">!</span> : c.otMin ? hoursDecimal(c.otMin) : "·"}
                      </td>
                    );
                  })}
                  <td className="px-2 text-right font-bold">{hoursDecimal(t.otMin)}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-border bg-muted">
                <td className="sticky left-0 z-10 bg-muted px-2 py-1.5 font-bold">All</td>
                {dayTotals.map((m, i) => (
                  <td key={days[i]} className="text-center font-bold">
                    {m ? hoursDecimal(m) : ""}
                  </td>
                ))}
                <td className="px-2 text-right font-bold">{hoursDecimal(total)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
