import { and, asc, eq, gte, inArray, isNull, lt, lte } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlarmClockPlus, CalendarPlus, Clock4 } from "lucide-react";
import { db } from "@/db";
import { entries, leaveTypes, punches } from "@/db/schema";
import { PhoneHeader } from "@/components/phone";
import { KindChip, RequestStatus } from "@/components/requests";
import { StatusPill } from "@/components/ui";
import { loadSheet } from "@/lib/attendance";
import { monthState } from "@/lib/months";
import { readParams, type SearchParams } from "@/lib/params";
import { REQUEST_DAYS_BACK } from "@/lib/requests";
import { breakMinutes, compOffClaimProblem, labelPunches, punchFixProblem, regulariseProblem } from "@/lib/rules";
import { requireEmployee } from "@/lib/session";
import { addDays, dateLabel, duration, hhmm, isDate, istStart, monthOf } from "@/lib/time";

const SOURCE = { device: "Face device", phone: "Phone", manual: "Added by HR", web: "Web" } as const;

export default async function MyDay({ searchParams }: { searchParams: SearchParams }) {
  const { employee: emp, today, tenant, can } = await requireEmployee();
  const q = await readParams(searchParams);
  const date = q("d");
  if (!isDate(date) || date > today) notFound();
  const sheet = await loadSheet(db, { tenantId: tenant.id, unitIds: [emp.unitId], from: date, to: date, today, employeeIds: [emp.id] });
  const c = sheet.cells.get(emp.id)?.get(date);
  const shift = sheet.shiftMinutes.get(emp.id) ?? 510;
  const list = await db
    .select({ at: punches.at, source: punches.source })
    .from(punches)
    .where(and(eq(punches.tenantId, tenant.id), eq(punches.employeeId, emp.id), isNull(punches.voidedAt), gte(punches.at, istStart(date)), lt(punches.at, istStart(addDays(date, 1)))))
    .orderBy(asc(punches.at));
  const dayEntries = await db
    .select({ e: entries, code: leaveTypes.code })
    .from(entries)
    .leftJoin(leaveTypes, eq(leaveTypes.id, entries.leaveTypeId))
    .where(and(eq(entries.tenantId, tenant.id), eq(entries.employeeId, emp.id), inArray(entries.status, ["approved", "pending"]), lte(entries.fromDate, date), gte(entries.toDate, date)));
  // What can still be asked for this day: within the request window, in an open month, nothing already asked.
  const askable = date >= addDays(today, -REQUEST_DAYS_BACK) && (await monthState(db, tenant.id, emp.unitId, monthOf(date))) === "open";
  const hasDayEntry = dayEntries.some((x) => x.e.type !== "comp_off_claim" && x.e.type !== "punch_fix");
  const canRegularise = askable && can.requests.regularise && !!c && !hasDayEntry && regulariseProblem(c, shift) === null;
  const labels = labelPunches(list.map((p) => p.at));
  const breakMin = c && !c.blank ? breakMinutes(c.pairs) : 0;
  const mark = (n: number, zero: string) => (n > 0 ? `${n} min` : zero);
  // A missed-punch fix (REQ-019): any time on the day would do (start of day, no punches to clash with).
  const canFix =
    askable && can.requests.punch_fix && !!c && !hasDayEntry && punchFixProblem({ cell: c, dayPunches: [], at: istStart(date), now: new Date(), date }) === null;
  const canClaim = askable && can.requests.comp_off_claim && !!c && !dayEntries.some((x) => x.e.type === "comp_off_claim") && compOffClaimProblem(c) === null;

  return (
    <main className="px-4 pt-5 pb-4">
      <PhoneHeader title={dateLabel(date)} />
      {!c || c.blank ? (
        <p className="text-sm text-muted-foreground">No attendance for this day.</p>
      ) : (
        <div className="card rise divide-y divide-border text-sm">
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-muted-foreground">Status</span>
            <StatusPill status={c.status} missing={c.missingPunch} offReason={c.offReason} leaveCode={c.leaveCode} regularised={c.regularised} />
          </div>
          <div className="flex justify-between px-4 py-3">
            <span className="text-muted-foreground">In · Out</span>
            <span className="num font-semibold">
              {hhmm(c.inAt)} · {hhmm(c.outAt)}
            </span>
          </div>
          <div className="flex justify-between px-4 py-3">
            <span className="text-muted-foreground">Worked</span>
            <span className="num font-semibold">
              {c.workedMin ? duration(c.workedMin) : "—"}
              {c.regularised ? <span className="ml-1 text-xs font-normal text-muted-foreground">(full shift)</span> : null}
            </span>
          </div>
          {breakMin > 0 ? (
            <div className="flex justify-between px-4 py-3">
              <span className="text-muted-foreground">Breaks</span>
              <span className="num font-semibold">{duration(breakMin)}</span>
            </div>
          ) : null}
          {c.lateMin !== null ? (
            <div className="flex justify-between px-4 py-3">
              <span className="text-muted-foreground">Late</span>
              <span className={`num font-semibold ${c.lateMin > 0 ? "text-status-warning" : ""}`}>{mark(c.lateMin, "On time")}</span>
            </div>
          ) : null}
          {c.earlyMin !== null ? (
            <div className="flex justify-between px-4 py-3">
              <span className="text-muted-foreground">Left early</span>
              <span className={`num font-semibold ${c.earlyMin > 0 ? "text-status-warning" : ""}`}>{mark(c.earlyMin, "No")}</span>
            </div>
          ) : null}
          {can.overtime ? (
            <div className="flex justify-between px-4 py-3">
              <span className="text-muted-foreground">Overtime</span>
              <span className="num font-semibold">{c.otMin ? duration(c.otMin) : "0h"}</span>
            </div>
          ) : null}
        </div>
      )}
      {dayEntries.length ? (
        <ul className="mt-4 space-y-2">
          {dayEntries.map(({ e, code }) => (
            <li key={e.id} className="card flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <KindChip type={e.type} leaveCode={code} />
                <span className="truncate text-xs text-muted-foreground">
                  {e.fromDate === e.toDate ? "" : `${dateLabel(e.fromDate)} – ${dateLabel(e.toDate)}`}
                  {e.punchAt ? `at ${hhmm(e.punchAt)}` : ""}
                </span>
              </span>
              <RequestStatus status={e.status} waitingFor="approval" />
            </li>
          ))}
        </ul>
      ) : null}

      {canRegularise || canClaim || canFix ? (
        <div className="mt-4 grid gap-2.5">
          {canRegularise ? (
            <Link href={`/m/requests/new?type=regularise&d=${date}`} className="btn-primary h-12 w-full rounded-xl text-[15px]">
              <Clock4 aria-hidden className="size-4" />
              Regularise this day
            </Link>
          ) : null}
          {canFix ? (
            <Link href={`/m/requests/new?type=punch_fix&d=${date}`} className={`${canRegularise ? "btn" : "btn-primary"} h-12 w-full rounded-xl text-[15px]`}>
              <AlarmClockPlus aria-hidden className="size-4" />
              Fix a missed punch
            </Link>
          ) : null}
          {canClaim ? (
            <Link href={`/m/requests/new?type=comp_off_claim&d=${date}`} className="btn-primary h-12 w-full rounded-xl text-[15px]">
              <CalendarPlus aria-hidden className="size-4" />
              Claim a comp-off for this day
            </Link>
          ) : null}
          {canRegularise ? (
            <p className="px-1 text-xs text-muted-foreground">
              {c?.outAt && !c.missingPunch ? "You left before the end of your shift." : "Your punch-out is missing."} Once your manager approves, the day counts as present with full shift hours.
            </p>
          ) : null}
        </div>
      ) : null}

      <h2 className="eyebrow mt-7 mb-2.5 px-1">Punches</h2>
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">None.</p>
      ) : (
        <ul className="card rise divide-y divide-border text-sm">
          {list.map((p, i) => (
            <li key={i} className="flex justify-between px-4 py-3">
              <span>
                <span className="num font-semibold">{hhmm(p.at)}</span>{" "}
                {labels[i] ? <span className="text-xs font-semibold text-muted-foreground">{labels[i]}</span> : <span className="text-xs text-muted-foreground">double read, not counted</span>}
              </span>
              <span className="text-muted-foreground">{SOURCE[p.source]}</span>
            </li>
          ))}
        </ul>
      )}
      {c?.missingPunch && !canRegularise && !canFix ? <p className="mt-3 rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-sm text-status-danger">A punch-out is missing on this day. Tell your HR so they can fix it.</p> : null}
    </main>
  );
}
