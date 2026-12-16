import Link from "next/link";
import { AlertTriangle, ArrowRight, Briefcase, Building2, CalendarOff, Clock3, DoorOpen, Palmtree, Repeat2, Timer, UserCheck, UserX } from "lucide-react";
import { db } from "@/db";
import { FilterBar, UnitSelect } from "@/components/filters";
import { Avatar, Card, Empty, Flash, Kpi, MonthBadge, PageHeader, Person } from "@/components/ui";
import { loadSheet, type DayCell } from "@/lib/attendance";
import { monthStates } from "@/lib/months";
import { presenceAt } from "@/lib/presence";
import { qs, readParams, type SearchParams } from "@/lib/params";
import { canSeeUnit } from "@/lib/scope";
import { requireHr } from "@/lib/session";
import { addDays, dateLabel, duration, hhmm, istMinutes, monthLabel, monthOf, shiftMonth } from "@/lib/time";

export default async function TodayPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  const chosen = q("unit");
  const unitIds = chosen && chosen !== "all" && canSeeUnit(ctx.allowed, chosen) ? [chosen] : ctx.allowed;
  const today = ctx.today;
  const monthStart = `${monthOf(today)}-01`;
  const weekAgo = addDays(today, -7);
  const from = monthStart < weekAgo ? monthStart : weekAgo;
  const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds, from, to: today, today });
  const lastMonth = shiftMonth(monthOf(today), -1);
  const states = await monthStates(db, ctx.tenantId, unitIds, lastMonth);

  type UnitRow = { present: number; absent: number; leave: number; comp_off: number; on_duty: number; off: number; missing: number; total: number };
  const blankRow = (): UnitRow => ({ present: 0, absent: 0, leave: 0, comp_off: 0, on_duty: 0, off: 0, missing: 0, total: 0 });
  const perUnit = new Map<string, UnitRow>(unitIds.map((id) => [id, blankRow()]));
  const all = blankRow();
  const missing: { emp: (typeof sheet.employees)[number]; cell: DayCell }[] = [];
  const notIn: (typeof sheet.employees)[number][] = [];
  let otMonth = 0;
  let insideNow = 0;
  const now = new Date();

  for (const emp of sheet.employees) {
    const row = sheet.cells.get(emp.id)!;
    const t = row.get(today);
    const u = perUnit.get(emp.unitId)!;
    if (t && !t.blank) {
      for (const r of [u, all]) {
        r[t.status] += 1;
        r.total += 1;
      }
      if (t.status === "absent") notIn.push(emp);
      if (presenceAt(t, now, now) === "in") insideNow += 1;
    }
    for (const c of row.values()) {
      if (c.date >= monthStart) otMonth += c.otMin;
      if (c.date >= weekAgo && c.date < today && c.missingPunch) {
        missing.push({ emp, cell: c });
        u.missing += 1;
        all.missing += 1;
      }
    }
  }
  missing.sort((a, b) => (a.cell.date < b.cell.date ? 1 : -1));
  const unitById = new Map(ctx.units.map((u) => [u.id, u]));
  const flash = { ok: q("ok"), err: q("err") };
  const hour = Math.floor(istMinutes(new Date()) / 60);
  const hello = hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 17 ? "Good afternoon" : hour >= 17 && hour < 22 ? "Good evening" : "Hello";
  const firstName = ctx.user.name.split(" ")[0];
  const expected = all.total - all.off;

  return (
    <>
      <PageHeader eyebrow={dateLabel(today)} title="Today" subtitle={`${hello}, ${firstName}. Here is how your ${unitIds.length === 1 ? "unit" : `${unitIds.length} units`} look right now.`} />
      <Flash {...flash} />
      <FilterBar>
        <UnitSelect units={ctx.units} value={unitIds.length === 1 ? unitIds[0] : "all"} allowAll />
      </FilterBar>

      <div className={`mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 ${ctx.features.overtime ? "xl:grid-cols-8" : "xl:grid-cols-7"}`}>
        <Kpi label="Present" value={all.present} tone="success" icon={UserCheck} hint={`of ${all.total} employees`} share={expected ? all.present / expected : 0} />
        <Kpi label="Not in yet" value={all.absent} tone="danger" icon={UserX} hint="no punch today" share={expected ? all.absent / expected : 0} />
        <Kpi
          label="Inside now"
          value={insideNow}
          tone="success"
          icon={DoorOpen}
          hint="on site right now"
          href={`/attendance/at${qs({ unit: unitIds.length === 1 ? unitIds[0] : undefined })}`}
        />
        <Kpi label="Leave" value={all.leave} tone="info" icon={Palmtree} hint="approved for today" />
        <Kpi label="Comp-Off" value={all.comp_off} tone="progress" icon={Repeat2} hint="for an off day worked" />
        <Kpi label="On-Duty" value={all.on_duty} tone="orange" icon={Briefcase} hint="away on work" />
        <Kpi label="Missing punch" value={all.missing} tone={all.missing ? "danger" : "neutral"} icon={AlertTriangle} hint="last 7 days" />
        {ctx.features.overtime ? (
          <Kpi label="OT this month" value={duration(otMonth)} tone="warning" icon={Timer} hint="categories that earn OT" href={`/overtime${qs({ unit: unitIds.length === 1 ? unitIds[0] : undefined })}`} />
        ) : null}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Missing punches · last 7 days" icon={Clock3} subtitle="A punch-out missing: fix these before the month is verified" flush>
          {missing.length === 0 ? (
            <div className="p-5">
              <Empty icon={UserCheck}>No missing punches. Good.</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto p-3">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Employee</th>
                  <th>Unit</th>
                  <th>In</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {missing.slice(0, 15).map(({ emp, cell }) => (
                  <tr key={`${emp.id}-${cell.date}`}>
                    <td className="whitespace-nowrap">{dateLabel(cell.date)}</td>
                    <td>
                      <Person name={emp.name} code={emp.code} size={28} />
                    </td>
                    <td>{unitById.get(emp.unitId)?.name}</td>
                    <td className="num">{hhmm(cell.inAt)}</td>
                    <td className="text-right">
                      <Link className="link inline-flex items-center gap-1" href={`/attendance/day${qs({ e: emp.id, d: cell.date })}`}>
                        Fix
                        <ArrowRight aria-hidden className="size-3.5" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
          {missing.length > 15 ? <p className="px-5 pb-4 text-xs text-muted-foreground">…and {missing.length - 15} more. See the month register.</p> : null}
        </Card>

        <Card title="Units" icon={Building2} subtitle="Today, and last month's close" flush>
          <div className="overflow-x-auto p-3">
          <table className="table">
            <thead>
              <tr>
                <th>Unit</th>
                <th className="text-right">Present</th>
                <th className="text-right">Not in</th>
                <th className="text-right">Leave / CO / OD</th>
                <th className="text-right">Missing (7d)</th>
                <th>{monthLabel(lastMonth)}</th>
              </tr>
            </thead>
            <tbody>
              {unitIds.map((id) => {
                const u = unitById.get(id)!;
                const r = perUnit.get(id)!;
                return (
                  <tr key={id}>
                    <td>
                      <Link className="link text-foreground" href={`/attendance${qs({ unit: id })}`}>
                        {u.name}
                      </Link>
                      <div className="text-xs text-muted-foreground">{u.location}</div>
                    </td>
                    <td className="num text-right font-semibold text-status-success">{r.present}</td>
                    <td className="num text-right">{r.absent}</td>
                    <td className="num text-right">
                      {r.leave} / {r.comp_off} / {r.on_duty}
                    </td>
                    <td className={`num text-right ${r.missing ? "font-semibold text-status-danger" : "text-muted-foreground"}`}>{r.missing}</td>
                    <td>
                      <Link href={`/register${qs({ unit: id, month: lastMonth })}`} className="inline-flex items-center gap-1.5">
                        <MonthBadge state={states.get(id)?.status ?? "open"} />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </Card>

        <Card title={`Not in yet · ${notIn.length}`} icon={CalendarOff} subtitle="Expected today, no punch so far" className="xl:col-span-2">
          {notIn.length === 0 ? (
            <Empty icon={UserCheck}>Everyone expected today has punched in.</Empty>
          ) : (
            <div className="flex flex-wrap gap-2">
              {notIn.slice(0, 60).map((e) => (
                <Link key={e.id} href={`/attendance/day${qs({ e: e.id, d: today })}`} className="chip py-1 pr-3 pl-1">
                  <Avatar name={e.name} size={22} />
                  <span className="font-semibold">{e.name}</span> <span className="text-muted-foreground">· {unitById.get(e.unitId)?.name}</span>
                </Link>
              ))}
              {notIn.length > 60 ? <span className="px-2 py-1 text-xs text-muted-foreground">…and {notIn.length - 60} more</span> : null}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
