import Link from "next/link";
import { db } from "@/db";
import { DateInput, FilterBar, UnitSelect } from "@/components/filters";
import { Card, Empty, PageHeader, Person } from "@/components/ui";
import { loadSheet } from "@/lib/attendance";
import { qs, readParams, type SearchParams } from "@/lib/params";
import { hourlyCounts, presenceAt } from "@/lib/presence";
import { canSeeUnit } from "@/lib/scope";
import { requireHr } from "@/lib/session";
import { dateLabel, hhmm, isDate, istAt, istMinutes, minutesToHhmm, parseHhmm } from "@/lib/time";

const pad = (n: number) => String(n).padStart(2, "0");

export default async function WhoWasInPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  if (ctx.units.length === 0) return <Empty>You have no unit yet. Ask an HR Admin.</Empty>;
  const unitId = canSeeUnit(ctx.allowed, q("unit")) ? q("unit")! : ctx.units[0].id;
  const unit = ctx.units.find((u) => u.id === unitId)!;
  const d = q("date");
  const date = isDate(d) && d <= ctx.today ? d : ctx.today;
  const now = new Date();
  const nowMin = istMinutes(now);
  let minutes = parseHhmm(q("time") ?? "") ?? nowMin;
  let asOfNow = false;
  if (date === ctx.today && minutes > nowMin) {
    minutes = nowMin;
    asOfNow = true;
  }
  const time = minutesToHhmm(minutes);
  // Today at the current minute means "now", so the count matches the Today page's "Inside now".
  const at = date === ctx.today && minutes === nowMin ? now : istAt(date, minutes);

  const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds: [unitId], from: date, to: date, today: ctx.today });
  const rows = sheet.employees.map((e) => ({ e, c: sheet.cells.get(e.id)!.get(date)! })).filter(({ c }) => !c.blank);
  const withPresence = rows.map((r) => ({ ...r, p: presenceAt(r.c, at, now) }));
  const inside = withPresence.filter((r) => r.p === "in").sort((a, b) => (a.c.inAt?.getTime() ?? 0) - (b.c.inAt?.getTime() ?? 0));
  const unknown = withPresence.filter((r) => r.p === "unknown");
  const hours = hourlyCounts(
    rows.map((r) => r.c),
    date,
    now,
  );
  const peak = Math.max(1, ...hours.map((h) => h ?? 0));
  const chosenHour = Math.floor(minutes / 60);
  const isToday = date === ctx.today;

  return (
    <>
      <PageHeader
        title="Who was in"
        subtitle={
          <>
            {unit.name} · {dateLabel(date)} · {time}
          </>
        }
        actions={
          <Link className="btn" href={`/attendance${qs({ unit: unitId, date })}`}>
            Back to the day list
          </Link>
        }
      />
      <FilterBar>
        <UnitSelect units={ctx.units} value={unitId} />
        <DateInput value={date} max={ctx.today} />
        <label className="block">
          <span className="label">Time</span>
          <input type="time" name="time" defaultValue={time} className="input" />
        </label>
      </FilterBar>
      {asOfNow ? <p className="mb-4 text-[13.5px] text-muted-foreground">Shown as of now ({time}).</p> : null}

      <Card title="Headcount by hour" className="mb-5">
        <div className="flex h-36 items-end gap-1" role="list">
          {hours.map((n, h) => {
            const label = `${pad(h)}:00`;
            if (n === null) {
              return (
                <div key={h} role="listitem" title={`${label} · later today`} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                  <div className="w-full flex-1 rounded-sm bg-muted/50" />
                  <span className="text-[10px] text-muted-foreground/60">{pad(h)}</span>
                </div>
              );
            }
            const pct = Math.round((n / peak) * 100);
            return (
              <Link
                key={h}
                role="listitem"
                href={`/attendance/at${qs({ unit: unitId, date, time: label })}`}
                title={`${label} · ${n} in`}
                className="group flex h-full flex-1 flex-col items-center justify-end gap-1"
              >
                <div className="flex w-full flex-1 items-end">
                  <div
                    className={`w-full rounded-sm transition group-hover:opacity-80 ${h === chosenHour ? "bg-primary" : "bg-primary/35"}`}
                    style={{ height: `${Math.max(pct, n > 0 ? 3 : 1)}%` }}
                  />
                </div>
                <span className={`text-[10px] ${h === chosenHour ? "font-semibold text-primary" : "text-muted-foreground"}`}>{pad(h)}</span>
              </Link>
            );
          })}
        </div>
      </Card>

      <p className="mb-3 text-sm font-medium">
        {inside.length} in · {unknown.length} unknown · {rows.length} employees
      </p>

      <Card title={`In at ${time}`} className="mb-5">
        {inside.length === 0 ? (
          <Empty>Nobody was in at {time}.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Category</th>
                  <th>In</th>
                  <th>Out</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {inside.map(({ e, c }) => (
                  <tr key={e.id}>
                    <td>
                      <Person name={e.name} code={e.code} size={28} />
                    </td>
                    <td className="text-muted-foreground">{ctx.categoryById.get(e.categoryId)?.name}</td>
                    <td className="num font-medium">{hhmm(c.inAt)}</td>
                    <td className="num font-medium">
                      {c.openIn && isToday ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-status-success">
                          <span className="size-1.5 animate-pulse rounded-full bg-status-success" />
                          at work
                        </span>
                      ) : (
                        hhmm(c.outAt)
                      )}
                    </td>
                    <td className="text-right">
                      <Link className="link" href={`/attendance/day${qs({ e: e.id, d: date })}`}>
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {unknown.length ? (
        <Card title="Missing punch, unknown">
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>In</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {unknown.map(({ e, c }) => (
                  <tr key={e.id}>
                    <td>
                      <Person name={e.name} code={e.code} size={28} />
                    </td>
                    <td className="num font-medium">{hhmm(c.inAt)}</td>
                    <td className="text-right">
                      <Link className="link" href={`/attendance/day${qs({ e: e.id, d: date })}`}>
                        Fix
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </>
  );
}
