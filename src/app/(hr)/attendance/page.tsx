import Link from "next/link";
import { db } from "@/db";
import { AutoSelect } from "@/components/client";
import { DateInput, FilterBar, UnitSelect } from "@/components/filters";
import { Empty, Person, Flash, MonthBadge, PageHeader, StatusPill } from "@/components/ui";
import { loadSheet } from "@/lib/attendance";
import { monthState } from "@/lib/months";
import { qs, readParams, type SearchParams } from "@/lib/params";
import { canSeeUnit } from "@/lib/scope";
import { requireHr } from "@/lib/session";
import { addDays, dateLabel, duration, hhmm, isDate, monthLabel, monthOf } from "@/lib/time";

const SHOW = [
  ["all", "Everyone"],
  ["missing", "Missing punch"],
  ["late", "Late"],
  ["early", "Left early"],
  ["present", "Present"],
  ["absent", "Absent"],
  ["leave", "Leave"],
  ["comp_off", "Comp-Off"],
  ["on_duty", "On-Duty"],
  ["ot", "With OT"],
] as const;

/** "<n> min" above 0, else "—" (0 and null alike) */
const minMark = (n: number | null) => (n && n > 0 ? <span className="font-semibold text-status-warning">{n} min</span> : "—");

export default async function AttendancePage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  if (ctx.units.length === 0) return <Empty>You have no unit yet. Ask an HR Admin.</Empty>;
  const unitId = canSeeUnit(ctx.allowed, q("unit")) ? q("unit")! : ctx.units[0].id;
  const unit = ctx.units.find((u) => u.id === unitId)!;
  const d = q("date");
  const date = isDate(d) && d <= ctx.today ? d : ctx.today;
  const show = q("show") ?? "all";
  const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds: [unitId], from: date, to: date, today: ctx.today });
  const state = await monthState(db, ctx.tenantId, unitId, monthOf(date));

  const rows = sheet.employees
    .map((e) => ({ e, c: sheet.cells.get(e.id)!.get(date)! }))
    .filter(({ c }) => !c.blank)
    .filter(({ c }) =>
      show === "all"
        ? true
        : show === "missing"
          ? c.missingPunch
          : show === "late"
            ? (c.lateMin ?? 0) > 0
            : show === "early"
              ? (c.earlyMin ?? 0) > 0
              : show === "ot"
                ? c.otMin > 0
                : c.status === show && !c.missingPunch,
    );

  return (
    <>
      <PageHeader
        title="Attendance"
        subtitle={
          <>
            {unit.name} · {dateLabel(date)} · {monthLabel(monthOf(date))} <MonthBadge state={state} />
          </>
        }
        actions={
          <>
            <Link className="btn" href={`/attendance${qs({ unit: unitId, date: addDays(date, -1), show })}`}>
              ‹ Previous day
            </Link>
            {date < ctx.today ? (
              <Link className="btn" href={`/attendance${qs({ unit: unitId, date: addDays(date, 1), show })}`}>
                Next day ›
              </Link>
            ) : null}
            <Link className="btn" href={`/attendance/at${qs({ unit: unitId, date })}`}>
              Who was in at an hour
            </Link>
          </>
        }
      />
      <Flash ok={q("ok")} err={q("err")} />
      <FilterBar>
        <UnitSelect units={ctx.units} value={unitId} />
        <DateInput value={date} max={ctx.today} />
        <label className="block min-w-40">
          <span className="label">Show</span>
          <AutoSelect name="show" defaultValue={show} className="input">
            {SHOW.filter(([v]) => v !== "ot" || ctx.features.overtime).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </AutoSelect>
        </label>
      </FilterBar>

      {state !== "open" ? (
        <p className="rise mb-4 rounded-xl border border-status-info/15 bg-status-info-soft px-3.5 py-2.5 text-[13.5px] font-medium text-status-info">
          {monthLabel(monthOf(date))} is {state} for {unit.name}, so this day can&apos;t be changed.
        </p>
      ) : null}

      <div className="card rise overflow-x-auto p-2">
        {rows.length === 0 ? (
          <div className="p-3">
            <Empty>Nobody to show for this filter.</Empty>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Category</th>
                <th>In</th>
                <th>Out</th>
                <th>Worked</th>
                <th>Late</th>
                <th>Early</th>
                {ctx.features.overtime ? <th>OT</th> : null}
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ e, c }) => (
                <tr key={e.id} className={c.missingPunch ? "bg-status-danger-soft/40" : ""}>
                  <td>
                    <Person name={e.name} code={e.code} size={28} />
                  </td>
                  <td className="text-muted-foreground">{ctx.categoryById.get(e.categoryId)?.name}</td>
                  <td className="num font-medium">{hhmm(c.inAt)}</td>
                  <td className="num font-medium">{c.openIn && date === ctx.today ? <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-status-success"><span className="size-1.5 animate-pulse rounded-full bg-status-success" />at work</span> : hhmm(c.outAt)}</td>
                  <td className="num text-muted-foreground">{c.workedMin ? duration(c.workedMin) : "—"}</td>
                  <td className="num">{minMark(c.lateMin)}</td>
                  <td className="num">{minMark(c.earlyMin)}</td>
                  {ctx.features.overtime ? <td className="num">{c.otMin ? <span className="font-semibold text-status-warning">{duration(c.otMin)}</span> : "—"}</td> : null}
                  <td>
                    <StatusPill status={c.status} missing={c.missingPunch} offReason={c.offReason} leaveCode={c.leaveCode} />
                    {c.offDayWork ? <span className="ml-1 text-xs text-muted-foreground">(worked on off day)</span> : null}
                  </td>
                  <td className="text-right">
                    <Link className="link" href={`/attendance/day${qs({ e: e.id, d: date })}`}>
                      {c.missingPunch ? "Fix" : "Open"}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{rows.length} shown.</p>
    </>
  );
}
