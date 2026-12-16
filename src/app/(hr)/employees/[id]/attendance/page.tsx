import { and, eq, gte, isNull, lt } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { punches } from "@/db/schema";
import { DateInput, FilterBar } from "@/components/filters";
import { Empty, PageHeader, StatusPill } from "@/components/ui";
import { loadSheet, punchTimesByDay, rangeFor, totalsOf } from "@/lib/attendance";
import { employeeInScope } from "@/lib/hrctx";
import { qs, readParams, type SearchParams } from "@/lib/params";
import { UserError } from "@/lib/scope";
import { requireHr } from "@/lib/session";
import { addDays, dateLabel, duration, hhmm, istStart } from "@/lib/time";

const SOURCE_LABEL = { device: "Device", phone: "Phone", manual: "Manual", web: "Web" } as const;
const minMark = (n: number | null) => (n && n > 0 ? <span className="font-semibold text-status-warning">{n} min</span> : "—");

export default async function EmployeeAttendancePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let emp;
  try {
    emp = await employeeInScope(db, ctx, id);
  } catch (e) {
    if (e instanceof UserError) notFound();
    throw e;
  }
  const { from, to, note } = rangeFor(q("from"), q("to"), ctx.today);
  const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds: [emp.unitId], from, to, today: ctx.today, employeeIds: [emp.id] });
  const punchRows = await db
    .select({ at: punches.at, source: punches.source })
    .from(punches)
    .where(
      and(
        eq(punches.tenantId, ctx.tenantId),
        eq(punches.employeeId, emp.id),
        isNull(punches.voidedAt),
        gte(punches.at, istStart(from)),
        lt(punches.at, istStart(addDays(to, 1))),
      ),
    );
  const times = punchTimesByDay(punchRows);
  const row = sheet.cells.get(emp.id);
  const cells = row ? sheet.dates.map((d) => row.get(d)!).filter((c) => !c.blank) : [];
  const t = totalsOf(row);
  const ot = ctx.features.overtime;
  const earnsOt = sheet.otCategoryIds.has(emp.categoryId);

  return (
    <>
      <PageHeader
        title={`${emp.name}: in and out`}
        subtitle={
          <>
            {emp.code} · {dateLabel(from)} to {dateLabel(to)}
          </>
        }
        actions={
          <Link className="btn" href={`/employees/${emp.id}`}>
            Back to {emp.name}
          </Link>
        }
      />
      <FilterBar>
        <DateInput name="from" label="From" value={from} max={to} />
        <DateInput name="to" label="To" value={to} max={ctx.today} />
      </FilterBar>
      {note ? <p className="mb-4 text-[13.5px] text-muted-foreground">{note}</p> : null}

      {!row ? (
        <Empty>No attendance to show: {emp.name} is inactive.</Empty>
      ) : cells.length === 0 ? (
        <Empty>No days to show in this range.</Empty>
      ) : (
        <>
          <div className="card rise overflow-x-auto p-2">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Status</th>
                  <th>In</th>
                  <th>Out</th>
                  <th>Worked</th>
                  <th>Late</th>
                  <th>Early</th>
                  {ot ? <th>OT</th> : null}
                  <th>Punches</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {cells.map((c) => (
                  <tr key={c.date} className={c.missingPunch ? "bg-status-danger-soft/40" : ""}>
                    <td className="whitespace-nowrap">{dateLabel(c.date)}</td>
                    <td>
                      <StatusPill status={c.status} missing={c.missingPunch} offReason={c.offReason} leaveCode={c.leaveCode} regularised={c.regularised} />
                    </td>
                    <td className="num font-medium">{hhmm(c.inAt)}</td>
                    <td className="num font-medium">
                      {c.openIn && c.date === ctx.today ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-status-success">
                          <span className="size-1.5 animate-pulse rounded-full bg-status-success" />
                          at work
                        </span>
                      ) : (
                        hhmm(c.outAt)
                      )}
                    </td>
                    <td className="num text-muted-foreground">{c.workedMin ? duration(c.workedMin) : "—"}</td>
                    <td className="num">{minMark(c.lateMin)}</td>
                    <td className="num">{minMark(c.earlyMin)}</td>
                    {ot ? <td className="num">{earnsOt && c.otMin ? <span className="font-semibold text-status-warning">{duration(c.otMin)}</span> : "—"}</td> : null}
                    <td className="num text-xs">
                      {(times.get(c.date) ?? []).map((p) => {
                          const src = p.source ? ` (${SOURCE_LABEL[p.source]})` : "";
                          return p.label ? `${p.label} ${p.time}${src}` : `(${p.time} double read${p.source ? `, ${SOURCE_LABEL[p.source]}` : ""})`;
                        }).join(", ") || "—"}
                    </td>
                    <td className="text-right">
                      <Link className="link" href={`/attendance/day${qs({ e: emp.id, d: c.date })}`}>
                        {c.missingPunch ? "Fix" : "Open"}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[13px] text-muted-foreground">
            Present {t.present} · Absent {t.absent} · Leave / CO / OD {t.leave} / {t.comp_off} / {t.on_duty} · Missing punch {t.missing} · Late {t.late} · Left early {t.early} · Worked{" "}
            {duration(t.workedMin)}
            {ot ? ` · OT ${duration(t.otMin)}` : ""}
          </p>
        </>
      )}
    </>
  );
}
