import { and, asc, desc, eq, gte, inArray, lt, lte } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { addEntryAction, addPunchAction, deleteEntryAction, voidPunchAction } from "@/app/actions/hr";
import { db } from "@/db";
import { auditLog, employees, entries, leaveTypes, punches, units, users } from "@/db/schema";
import { KindChip, RequestStatus } from "@/components/requests";
import { Card, Empty, Field, Flash, MonthBadge, PageHeader, StatusPill } from "@/components/ui";
import { loadSheet } from "@/lib/attendance";
import { employeeInScope } from "@/lib/hrctx";
import { typesFor } from "@/lib/leave";
import { monthState } from "@/lib/months";
import { qs, readParams, type SearchParams } from "@/lib/params";
import { breakMinutes, ENTRY_LABEL, labelPunches } from "@/lib/rules";
import { UserError } from "@/lib/scope";
import { requireHr } from "@/lib/session";
import { addDays, dateLabel, duration, hhmm, isDate, istStart, minutesToHhmm, monthLabel, monthOf } from "@/lib/time";

const SOURCE_LABEL = { device: "Face device", phone: "Phone", manual: "Added by HR", web: "Web" } as const;

export default async function DayPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  const date = q("d");
  if (!isDate(date)) notFound();
  let emp;
  try {
    emp = await employeeInScope(db, ctx, q("e") ?? "");
  } catch (e) {
    if (e instanceof UserError) notFound();
    throw e;
  }
  const [unit] = await db.select().from(units).where(eq(units.id, emp.unitId));
  const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds: [emp.unitId], from: date, to: date, today: ctx.today, employeeIds: [emp.id] });
  const cell = sheet.cells.get(emp.id)?.get(date);
  const state = await monthState(db, ctx.tenantId, emp.unitId, monthOf(date));
  const editable = state === "open" && date <= ctx.today;

  const dayPunches = await db
    .select({ p: punches, by: users.name })
    .from(punches)
    .leftJoin(users, eq(users.id, punches.createdBy))
    .where(and(eq(punches.tenantId, ctx.tenantId), eq(punches.employeeId, emp.id), gte(punches.at, istStart(date)), lt(punches.at, istStart(addDays(date, 1)))))
    .orderBy(asc(punches.at));
  const dayEntries = await db
    .select({ e: entries, leaveCode: leaveTypes.code, hrName: users.name, managerName: employees.name })
    .from(entries)
    .leftJoin(leaveTypes, eq(leaveTypes.id, entries.leaveTypeId))
    .leftJoin(users, eq(users.id, entries.decidedBy))
    .leftJoin(employees, eq(employees.id, entries.decidedByEmployeeId))
    .where(
      and(
        eq(entries.tenantId, ctx.tenantId),
        eq(entries.employeeId, emp.id),
        inArray(entries.status, ["approved", "pending"]),
        lte(entries.fromDate, date),
        gte(entries.toDate, date),
      ),
    );
  // A day holds at most one day entry (leave, comp-off, on-duty or a regularisation); a comp-off claim and
  // missed-punch fixes (REQ-019) sit beside it.
  const found = dayEntries.find((x) => x.e.type !== "comp_off_claim" && x.e.type !== "punch_fix");
  const fixes = dayEntries.filter((x) => x.e.type === "punch_fix" && x.e.status === "pending");
  const claim = dayEntries.find((x) => x.e.type === "comp_off_claim");
  const entry = found?.e;
  const category = ctx.categoryById.get(emp.categoryId);
  const leaveChoices = ctx.features.leave && category
    ? typesFor(await db.select().from(leaveTypes).where(eq(leaveTypes.tenantId, ctx.tenantId)).orderBy(asc(leaveTypes.sort)), category)
    : [];
  const earnsOt = sheet.otCategoryIds.has(emp.categoryId);
  const history = await db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, ctx.tenantId), eq(auditLog.employeeId, emp.id), eq(auditLog.date, date)))
    .orderBy(desc(auditLog.at))
    .limit(20);

  const back = `/attendance/day${qs({ e: emp.id, d: date })}`;
  // In/Out by order among the counted (non-voided, deduplicated) punches; a double read is marked, not counted.
  const live = dayPunches.filter(({ p }) => !p.voidedAt);
  const liveLabels = labelPunches(live.map(({ p }) => p.at));
  const labelOf = new Map(live.map(({ p }, i) => [p.id, liveLabels[i]]));
  const breakMin = cell ? breakMinutes(cell.pairs) : 0;
  const shiftWin = sheet.shiftWindow.get(emp.id);
  const mark = (n: number | null, zero: string) => (n === null ? "—" : n > 0 ? `${n} min` : zero);

  return (
    <>
      <PageHeader
        title={emp.name}
        subtitle={
          <>
            {emp.code} · {category?.name} · {unit?.name} · {dateLabel(date)} <MonthBadge state={state} />
          </>
        }
        actions={
          <>
            <Link className="btn" href={`/attendance/day${qs({ e: emp.id, d: addDays(date, -1) })}`}>
              ‹ Day before
            </Link>
            {date < ctx.today ? (
              <Link className="btn" href={`/attendance/day${qs({ e: emp.id, d: addDays(date, 1) })}`}>
                Day after ›
              </Link>
            ) : null}
            <Link className="btn" href={`/attendance${qs({ unit: emp.unitId, date })}`}>
              Back to the day list
            </Link>
          </>
        }
      />
      <Flash ok={q("ok")} err={q("err")} />
      {!editable ? (
        <p className="mb-4 rounded-md bg-status-info-soft px-3 py-2 text-sm text-status-info">
          {monthLabel(monthOf(date))} is {state} for {unit?.name}. To change this day, an HR Admin must reopen the month in the Month register.
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="The day">
          {cell && !cell.blank ? (
            <dl className="grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                <StatusPill status={cell.status} missing={cell.missingPunch} offReason={cell.offReason} leaveCode={cell.leaveCode} regularised={cell.regularised} />
              </dd>
              <dt className="text-muted-foreground">In</dt>
              <dd className="font-bold">{hhmm(cell.inAt)}</dd>
              <dt className="text-muted-foreground">Out</dt>
              <dd className="font-bold">{hhmm(cell.outAt)}</dd>
              <dt className="text-muted-foreground">Worked</dt>
              <dd>
                {duration(cell.workedMin)}
                {cell.regularised ? <span className="text-xs text-muted-foreground"> (full shift, regularised)</span> : null}
                {breakMin > 0 ? <div className="text-xs text-muted-foreground">Breaks {duration(breakMin)}</div> : null}
              </dd>
              <dt className="text-muted-foreground">Late</dt>
              <dd className={(cell.lateMin ?? 0) > 0 ? "font-semibold text-status-warning" : ""}>{mark(cell.lateMin, "On time")}</dd>
              <dt className="text-muted-foreground">Left early</dt>
              <dd className={(cell.earlyMin ?? 0) > 0 ? "font-semibold text-status-warning" : ""}>{mark(cell.earlyMin, "No")}</dd>
              {ctx.features.overtime ? (
                <>
                  <dt className="text-muted-foreground">OT</dt>
                  <dd>{earnsOt ? duration(cell.otMin) : `${category?.name ?? "This category"} earns no OT`}</dd>
                </>
              ) : null}
            </dl>
          ) : (
            <Empty>No status for this day (before joining, or in the future).</Empty>
          )}
          {cell && !cell.blank && !cell.locked && shiftWin ? (
            <p className="mt-3 text-xs text-muted-foreground">
              Against shift {minutesToHhmm(shiftWin.startMin)}–{minutesToHhmm(shiftWin.endMin)}, grace {sheet.graceMin} min
            </p>
          ) : null}
          {cell?.missingPunch ? (
            <p className="mt-3 text-sm text-status-danger">A punch-out is missing (an odd number of punches). Add the missing out-time below, or remove a wrong punch.</p>
          ) : null}
        </Card>

        <Card title="Punches" className="lg:col-span-2">
          {dayPunches.length === 0 ? (
            <Empty>No punches on this day.</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>In / Out</th>
                  <th>From</th>
                  <th>Note</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {dayPunches.map(({ p, by }) => (
                  <tr key={p.id} className={p.voidedAt ? "text-muted-foreground line-through" : ""}>
                    <td className="font-bold">{hhmm(p.at)}</td>
                    <td className="text-xs">
                      {p.voidedAt ? "" : labelOf.get(p.id) ? (
                        <span className="font-semibold">{labelOf.get(p.id)}</span>
                      ) : (
                        <span className="text-muted-foreground">double read, not counted</span>
                      )}
                    </td>
                    <td>
                      {SOURCE_LABEL[p.source]}
                      {p.source === "manual" && by ? ` (${by})` : ""}
                      {(p.source === "phone" || p.source === "web") && p.lat !== null ? <span className="text-xs text-muted-foreground"> · ±{Math.round(p.accuracyM ?? 0)} m</span> : null}
                    </td>
                    <td className="text-xs">{p.voidedAt ? `Removed: ${p.voidReason}` : (p.note ?? "")}</td>
                    <td className="text-right">
                      {!p.voidedAt && editable ? (
                        <form action={voidPunchAction} className="flex items-center justify-end gap-1.5">
                          <input type="hidden" name="punchId" value={p.id} />
                          <input type="hidden" name="back" value={back} />
                          <input name="reason" required minLength={3} placeholder="Why remove?" className="input w-36 py-1 text-xs no-underline" />
                          <button className="btn-danger py-1 text-xs">Remove</button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {editable ? (
            <form action={addPunchAction} className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4">
              <input type="hidden" name="employeeId" value={emp.id} />
              <input type="hidden" name="date" value={date} />
              <input type="hidden" name="back" value={back} />
              <Field label="Add a punch at">
                <input type="time" name="time" required className="input w-32" />
              </Field>
              <Field label="Reason" className="min-w-64 flex-1">
                <input name="reason" required minLength={3} placeholder="e.g. Forgot to punch out, confirmed by supervisor" className="input" />
              </Field>
              <button className="btn-primary">Add punch</button>
            </form>
          ) : null}
        </Card>

        <Card title="Leave, Comp-Off, On-Duty or Regularisation" className="lg:col-span-2">
          {claim ? (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-status-progress-soft/60 px-3 py-2 text-sm">
              <KindChip type="comp_off_claim" />
              <span>{claim.e.status === "approved" ? "A comp-off was earned for working this day." : "A comp-off is claimed for working this day."}</span>
              <RequestStatus status={claim.e.status} />
            </div>
          ) : null}
          {fixes.map(({ e }) => (
            <div key={e.id} className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-status-warning-soft/60 px-3 py-2 text-sm">
              <KindChip type="punch_fix" />
              <span>
                A punch at {hhmm(e.punchAt)} is asked: “{e.note}”.
              </span>
              <RequestStatus status="pending" waitingFor="approval" />
              <Link className="link text-xs" href="/requests?type=punch_fix">
                Decide in Requests
              </Link>
            </div>
          ))}
          {entry ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <KindChip type={entry.type} leaveCode={found.leaveCode} />
                <span>
                  {entry.fromDate === entry.toDate ? dateLabel(entry.fromDate) : `${dateLabel(entry.fromDate)} to ${dateLabel(entry.toDate)}`}
                </span>
                {entry.status === "pending" ? <RequestStatus status="pending" waitingFor="approval" /> : null}
                {entry.status === "approved" && (found.managerName || found.hrName) && entry.source === "employee" ? (
                  <span className="text-xs text-muted-foreground">
                    approved by {found.managerName ? `${found.managerName} (manager)` : `${found.hrName} (HR)`}
                  </span>
                ) : null}
                {entry.note ? <span className="text-muted-foreground">· “{entry.note}”</span> : null}
              </div>
              {entry.status === "pending" ? (
                <Link className="btn py-1 text-xs" href={`/requests?type=${entry.type}`}>
                  Approve or reject
                </Link>
              ) : editable ? (
                <form action={deleteEntryAction} className="flex items-center gap-1.5">
                  <input type="hidden" name="entryId" value={entry.id} />
                  <input type="hidden" name="back" value={back} />
                  <input name="reason" required minLength={3} placeholder="Why remove?" className="input w-40 py-1 text-xs" />
                  <button className="btn-danger py-1 text-xs">Remove {ENTRY_LABEL[entry.type].toLowerCase()}</button>
                </form>
              ) : null}
            </div>
          ) : editable ? (
            <form action={addEntryAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="employeeId" value={emp.id} />
              <input type="hidden" name="back" value={back} />
              <Field label="Type">
                <select name="type" className="input w-48" defaultValue={leaveChoices[0] ? `leave:${leaveChoices[0].id}` : "leave"}>
                  {ctx.features.leave && leaveChoices.length ? (
                    leaveChoices.map((t) => (
                      <option key={t.id} value={`leave:${t.id}`}>
                        Leave · {t.code} ({t.name})
                      </option>
                    ))
                  ) : (
                    <option value="leave">Leave</option>
                  )}
                  <option value="comp_off">Comp-Off</option>
                  <option value="on_duty">On-Duty</option>
                </select>
              </Field>
              <Field label="From">
                <input type="date" name="from" defaultValue={date} required className="input" />
              </Field>
              <Field label="To">
                <input type="date" name="to" defaultValue={date} required className="input" />
              </Field>
              <Field label="Note" className="min-w-48 flex-1">
                <input name="note" placeholder="e.g. Site visit to JSW Dolvi" className="input" />
              </Field>
              <button className="btn-primary">Save</button>
            </form>
          ) : (
            <Empty>No entry on this day.</Empty>
          )}
        </Card>

        <Card title="History of this day">
          {history.length === 0 ? (
            <Empty>No changes.</Empty>
          ) : (
            <ul className="space-y-2 text-xs">
              {history.map((h) => (
                <li key={h.id}>
                  <span className="font-bold">{h.actorName}</span> · {h.action.replace(".", " ")} · {h.at.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                  {h.reason ? <div className="text-muted-foreground">“{h.reason}”</div> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
