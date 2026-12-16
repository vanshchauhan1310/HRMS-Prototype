import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { db } from "@/db";
import { leaveTone } from "@/components/leave-table";
import { STATUS_TONE, StatusPill } from "@/components/ui";
import { appliedDays, dayTimeline, loadSheet, punchesOnDay, totalsOf, type AppliedDay } from "@/lib/attendance";
import { readParams, type SearchParams } from "@/lib/params";
import { ENTRY_LABEL, regulariseProblem, STATUS_LABEL, statusCode } from "@/lib/rules";
import { requireEmployee } from "@/lib/session";
import { dateLabel, dayName, duration, hhmm, isDate, isMonth, monthDays, monthLabel, monthOf, shiftMonth, weekday } from "@/lib/time";

/** The colour assigned to an applied day's code: every code, OD included, from leaveTone (REQ-026, REQ-028). */
const appliedTone = (a: AppliedDay) => leaveTone(a.code).chip;
const appliedName = (a: AppliedDay) => (a.type === "leave" ? `Leave · ${a.code}` : ENTRY_LABEL[a.type]);
const SOURCE_NAME = { device: "Face device", phone: "Phone", manual: "Added by HR", web: "Web" } as const;

export default async function MyAttendance({ searchParams }: { searchParams: SearchParams }) {
  const { employee: emp, today, tenant, can } = await requireEmployee();
  const q = await readParams(searchParams);
  const thisMonth = monthOf(today);
  const m = q("month");
  // Up to 12 months ahead, so leave applied for later shows (REQ-026 #4).
  const lastMonth = shiftMonth(thisMonth, 12);
  const month = isMonth(m) && m <= lastMonth ? m : thisMonth;
  const days = monthDays(month);
  const [sheet, applied] = await Promise.all([
    loadSheet(db, { tenantId: tenant.id, unitIds: [emp.unitId], from: days[0], to: days[days.length - 1], today, employeeIds: [emp.id] }),
    appliedDays(db, tenant.id, emp.id, days[0], days[days.length - 1]),
  ]);
  const row = sheet.cells.get(emp.id);
  // The tapped day (REQ-031): ?day=, else today when it is in this month.
  const dq = q("day");
  const selected = isDate(dq) && monthOf(dq) === month ? dq : monthOf(today) === month ? today : null;
  const steps = selected && selected <= today ? dayTimeline(await punchesOnDay(db, tenant.id, emp.id, selected)) : [];
  const sel = selected ? row?.get(selected) : undefined;
  const selApplied = selected ? applied.get(selected) : undefined;
  const lastStep = steps.findLast((x) => x.label);
  const atWork = selected === today && lastStep?.label === "In";
  const t = totalsOf(row);
  const lead = weekday(days[0]);
  const shift = sheet.shiftMinutes.get(emp.id) ?? 510;
  // An applied day shows in its code's colour when nothing else decides the day (REQ-026 #2).
  const appliedOn = (d: string) => {
    const a = applied.get(d);
    const c = row?.get(d);
    if (!a || c?.missingPunch) return undefined;
    return !c || c.blank || c.status === "leave" || c.status === "comp_off" || c.status === "on_duty" || c.status === "absent" ? a : undefined;
  };
  const shown = days.map(appliedOn).filter((a): a is AppliedDay => !!a);
  const legend = [...new Map(shown.map((a) => [a.code, a])).values()];

  return (
    <main className="px-4 pt-5 pb-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
      {/* Laptop (REQ-022 #5): the month on the left, the days list on the right. */}
      <div className="min-w-0">
      <div className="mb-4 flex items-center justify-between">
        <Link className="btn size-11 rounded-full px-0" href={`/m/attendance?month=${shiftMonth(month, -1)}`} aria-label="Previous month">
          <ChevronLeft aria-hidden className="size-4" />
        </Link>
        <div className="text-center">
          <div className="eyebrow">My attendance</div>
          <h1 className="text-xl font-semibold tracking-[-0.02em]">{monthLabel(month)}</h1>
        </div>
        {month < lastMonth ? (
          <Link className="btn size-11 rounded-full px-0" href={`/m/attendance?month=${shiftMonth(month, 1)}`} aria-label="Next month">
            <ChevronRight aria-hidden className="size-4" />
          </Link>
        ) : (
          <span className="size-11" />
        )}
      </div>
      <div className="card rise grid grid-cols-7 gap-1 p-2.5 text-center text-xs min-[360px]:gap-1.5 min-[360px]:p-3">
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
          <div key={i} className="py-1 text-[11px] font-semibold text-muted-foreground">
            {d}
          </div>
        ))}
        {Array.from({ length: lead }).map((_, i) => (
          <div key={`l${i}`} />
        ))}
        {days.map((d) => {
          const c = row?.get(d);
          const a = appliedOn(d);
          const waiting = a?.status === "pending";
          const tone = a ? appliedTone(a) : !c || c.blank ? "bg-muted text-muted-foreground" : c.missingPunch ? "bg-status-danger-soft text-status-danger" : STATUS_TONE[c.status];
          const label = a ? `${a.code}${waiting ? "?" : ""}` : c && !c.blank ? (c.missingPunch ? "P!" : statusCode(c)) : "";
          return (
            <Link
              key={d}
              href={`/m/attendance?month=${month}&day=${d}#timeline`}
              scroll={false}
              aria-current={d === selected ? "date" : undefined}
              title={a ? `${a.code} ${waiting ? "waiting for approval" : "approved"}` : undefined}
              aria-label={a ? `${Number(d.slice(8))}: ${a.code} ${waiting ? "waiting for approval" : "approved"}` : undefined}
              className={`block min-h-11 min-w-0 rounded-lg py-1.5 transition active:scale-95 ${tone} ${waiting ? "outline-1 -outline-offset-2 outline-current outline-dashed" : ""} ${
                d === selected ? "ring-2 ring-foreground/70 ring-offset-1 ring-offset-card" : d === today ? "ring-2 ring-primary ring-offset-1 ring-offset-card" : ""
              }`}
            >
              <div className="num font-semibold">{Number(d.slice(8))}</div>
              <div className="text-[11px] leading-tight">{label}</div>
            </Link>
          );
        })}
      </div>
      {legend.length ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-[11px] text-muted-foreground">
          {legend.map((a) => (
            <span key={a.code} className="inline-flex items-center gap-1.5">
              <span className={`inline-grid h-5 min-w-7 place-items-center rounded px-1 text-[10px] font-bold ${appliedTone(a)}`}>{a.code}</span>
              {a.type === "leave" ? "Leave" : ENTRY_LABEL[a.type]}
            </span>
          ))}
          {shown.some((a) => a.status === "pending") ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-5 w-7 rounded outline-1 -outline-offset-2 outline-current outline-dashed" />
              Waiting
            </span>
          ) : null}
        </div>
      ) : null}
      {selected ? (
        <section id="timeline" className="card rise mt-4 scroll-mt-4 p-4" aria-label={`Check-ins on ${dateLabel(selected)}`}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="eyebrow">Check-in timeline</div>
              <h2 className="text-[15px] font-semibold">
                {dateLabel(selected)} <span className="text-xs font-medium text-muted-foreground">{dayName(selected)}</span>
              </h2>
            </div>
            {sel && !sel.blank ? (
              <StatusPill status={sel.status} missing={sel.missingPunch} offReason={sel.offReason} leaveCode={sel.leaveCode} regularised={sel.regularised} />
            ) : selApplied ? (
              <span className={`inline-grid h-6 place-items-center rounded-md px-2 text-[11px] font-bold ${appliedTone(selApplied)}`}>{selApplied.code}</span>
            ) : null}
          </div>
          {selApplied ? (
            <p className="mb-3 text-[13px] text-muted-foreground">
              {appliedName(selApplied)} ·{" "}
              <span className={`font-semibold ${selApplied.status === "pending" ? "text-status-warning" : "text-foreground/80"}`}>{selApplied.status === "pending" ? "Waiting" : "Approved"}</span>
            </p>
          ) : null}
          {steps.length ? (
            <ol className="ml-1.5 border-l-2 border-border">
              {steps.map((st, i) => (
                <li key={i} className="pb-3 last:pb-0">
                  {st.gapKind ? (
                    <div className={`mb-2 pl-5 text-[11.5px] font-semibold ${st.gapKind === "worked" ? "text-status-success" : "text-muted-foreground"}`}>
                      {st.gapKind === "worked" ? "Worked" : "Break"} {duration(st.gapMin ?? 0)}
                    </div>
                  ) : null}
                  <div className="flex items-center gap-2 text-sm">
                    <span
                      aria-hidden
                      className={`-ml-[7px] size-3 shrink-0 rounded-full ring-2 ring-card ${
                        st.label === "In" ? "bg-status-success" : st.label === "Out" ? "bg-status-neutral" : "border-2 border-muted-foreground/50 bg-card"
                      }`}
                    />
                    <span className="num ml-2 font-semibold">{st.time}</span>
                    <span className={`text-xs font-semibold ${st.label ? "text-foreground/80" : "text-muted-foreground"}`}>{st.label ?? "Double read, not counted"}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{SOURCE_NAME[st.source]}</span>
                  </div>
                </li>
              ))}
              {atWork ? (
                <li className="flex items-center gap-2 pt-3 text-[12.5px] font-semibold text-status-success">
                  <span aria-hidden className="-ml-[7px] size-3 shrink-0 animate-pulse rounded-full bg-status-success ring-2 ring-card" />
                  <span className="ml-2">At work now</span>
                </li>
              ) : null}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">{selected >= today ? "No check-ins yet." : "No check-ins."}</p>
          )}
          {sel && !sel.blank && (sel.workedMin || (sel.lateMin ?? 0) > 0 || (sel.earlyMin ?? 0) > 0) ? (
            <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
              {[
                sel.workedMin ? `Worked ${duration(sel.workedMin)}` : "",
                (sel.lateMin ?? 0) > 0 ? `Late ${sel.lateMin} min` : "",
                (sel.earlyMin ?? 0) > 0 ? `Left early ${sel.earlyMin} min` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
          {selected <= today ? (
            <Link href={`/m/attendance/day?d=${selected}`} className="hit mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-primary hover:underline">
              Day details
              <ChevronRight aria-hidden className="size-3.5" />
            </Link>
          ) : null}
        </section>
      ) : (
        <p className="mt-3 px-1 text-xs text-muted-foreground">Tap a day to see its check-ins.</p>
      )}
      <div className="card rise mt-4 grid grid-cols-3 gap-y-2 divide-x divide-border py-4 text-center text-sm">
        <div>
          <div className="num text-2xl font-semibold text-status-success">{t.present}</div>
          <div className="text-xs text-muted-foreground">
            {STATUS_LABEL.present}
            {t.regularised ? ` · ${t.regularised} RG` : ""}
          </div>
        </div>
        <div>
          <div className="num text-2xl font-semibold text-status-danger">{t.absent}</div>
          <div className="text-xs text-muted-foreground">{STATUS_LABEL.absent}</div>
        </div>
        <div>
          <div className="num text-2xl font-semibold text-status-info">{t.leave + t.comp_off + t.on_duty}</div>
          <div className="text-xs text-muted-foreground">Leave / CO / OD</div>
        </div>
        <div className="col-span-3 !border-l-0 border-t border-border pt-3 text-xs text-muted-foreground">
          Late <span className="num font-semibold text-foreground">{t.late}</span> · Left early <span className="num font-semibold text-foreground">{t.early}</span> this month
        </div>
        {can.overtime ? (
          <div className="col-span-3 !border-l-0 border-t border-border pt-3">
            <span className="num font-semibold text-status-warning">{duration(t.otMin)}</span> <span className="text-xs text-muted-foreground">overtime this month</span>
          </div>
        ) : null}
      </div>
      </div>
      <div className="min-w-0">
      <h2 className="mt-7 mb-2.5 px-1 text-[13px] font-semibold text-muted-foreground lg:mt-0">Days</h2>
      <ul className="card rise divide-y divide-border text-sm">
        {[...days]
          .reverse()
          .filter((d) => d > today && applied.has(d))
          .map((d) => {
            const a = applied.get(d)!;
            return (
              <li key={d} className="flex min-h-11 items-center justify-between gap-2 px-4 py-2.5">
                <span className="w-14">
                  <span className="num font-semibold">{d.slice(8)}</span> <span className="text-xs text-muted-foreground">{dayName(d)}</span>
                </span>
                <span className="flex-1" />
                <span className="text-right text-[13px] leading-tight font-semibold text-foreground/80">
                  {appliedName(a)}
                  <span className={`block text-[10.5px] font-semibold ${a.status === "pending" ? "text-status-warning" : "text-muted-foreground"}`}>{a.status === "pending" ? "Waiting" : "Approved"}</span>
                </span>
              </li>
            );
          })}
        {[...days]
          .reverse()
          .map((d) => row?.get(d))
          .filter((c): c is NonNullable<typeof c> => !!c && !c.blank)
          .map((c) => (
            <li key={c.date}>
              <Link href={`/m/attendance/day?d=${c.date}`} className="flex min-h-11 items-center justify-between gap-2 px-4 py-2.5 transition hover:bg-muted/50 active:bg-muted">
                <span className="w-14">
                  <span className="num font-semibold">{c.date.slice(8)}</span> <span className="text-xs text-muted-foreground">{dayName(c.date)}</span>
                </span>
                <span className="num flex-1 text-muted-foreground">
                  {c.inAt ? `${hhmm(c.inAt)} – ${c.openIn && c.date === today ? "at work" : hhmm(c.outAt)}` : ""}
                  {(c.lateMin ?? 0) > 0 || (c.earlyMin ?? 0) > 0 ? (
                    <span className="block text-[11px] font-semibold text-status-warning">
                      {[(c.lateMin ?? 0) > 0 ? `Late ${c.lateMin} min` : "", (c.earlyMin ?? 0) > 0 ? `Left early ${c.earlyMin} min` : ""].filter(Boolean).join(" · ")}
                    </span>
                  ) : null}
                  {can.overtime && c.otMin ? <span className="ml-1 text-xs font-semibold text-status-warning">+{duration(c.otMin)} OT</span> : null}
                </span>
                <span className={`text-right text-[13px] leading-tight font-semibold ${c.missingPunch || c.status === "absent" ? "text-status-danger" : c.status === "present" ? "text-status-success" : "text-foreground/80"}`}>
                  {c.regularised
                    ? "Regularised"
                    : c.missingPunch
                    ? "Missing punch"
                    : c.status === "off"
                      ? c.offReason === "holiday"
                        ? "Holiday"
                        : "Weekly off"
                      : c.status === "leave" && c.leaveCode
                        ? `Leave · ${c.leaveCode}`
                        : STATUS_LABEL[c.status]}
                  {can.requests.regularise && !c.locked && regulariseProblem(c, shift) === null ? (
                    <span className="block text-[10.5px] font-semibold text-status-warning">{c.missingPunch ? "Can regularise" : "Short day · can regularise"}</span>
                  ) : null}
                </span>
                <ChevronRight aria-hidden className="size-4 text-muted-foreground/60" />
              </Link>
            </li>
          ))}
      </ul>
      <p className="mt-3 px-1 text-xs text-muted-foreground">Something wrong? Tell your HR; they correct it before the month is locked.</p>
      </div>
    </main>
  );
}
