import { and, asc, eq, gte, isNull, lte, or } from "drizzle-orm";
import Link from "next/link";
import { CalendarDays, ChevronRight, FileText, MapPin, PartyPopper, Palmtree, ScanFace, Timer, Wallet } from "lucide-react";
import { db } from "@/db";
import { holidays, shifts } from "@/db/schema";
import { phonePunchAction } from "@/app/actions/phone";
import { CheckInButton } from "@/components/client";
import { TodayCard } from "@/components/today-card";
import { Tile } from "@/components/phone";
import { Avatar, Flash, StatusPill } from "@/components/ui";
import { loadSheet, totalsOf } from "@/lib/attendance";
import { loadCompOff } from "@/lib/compoff";
import { loadLeaveBook } from "@/lib/leave";
import { readParams, type SearchParams } from "@/lib/params";
import { todaysPunches } from "@/lib/phone";
import { pendingForManager } from "@/lib/requests";
import { regulariseProblem } from "@/lib/rules";
import { requireEmployee } from "@/lib/session";
import { addDays, dateLabel, duration, hhmm, istMinutes, minutesToHhmm, monthLabel, monthOf } from "@/lib/time";
import { dayNoteOf, punchFixLinkDay, timelineChips, todaySummary } from "@/lib/today";

const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace(/0$/, ""));

export default async function PhoneHome({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireEmployee();
  const { employee: emp, unit, today, tenant, can } = ctx;
  const q = await readParams(searchParams);
  const punches = await todaysPunches(db, emp);
  const month = monthOf(today);
  const sheet = await loadSheet(db, { tenantId: tenant.id, unitIds: [emp.unitId], from: `${month}-01`, to: today, today, employeeIds: [emp.id] });
  const row = sheet.cells.get(emp.id);
  const cell = row?.get(today);
  const t = totalsOf(row);
  const book = can.leave ? await loadLeaveBook(db, tenant.id, [emp], today) : null;
  const leaveRows = book?.rows.get(emp.id) ?? [];
  const [nextHoliday] = await db
    .select()
    .from(holidays)
    .where(and(eq(holidays.tenantId, tenant.id), gte(holidays.date, today), lte(holidays.date, addDays(today, 120)), or(isNull(holidays.unitId), eq(holidays.unitId, emp.unitId))))
    .orderBy(asc(holidays.date))
    .limit(1);

  const compOff = can.compOff ? (await loadCompOff(db, tenant.id, [emp], ctx.features)).get(emp.id) : undefined;
  const [shift] = emp.shiftId ? await db.select().from(shifts).where(eq(shifts.id, emp.shiftId)) : [];
  const shiftMinutes = sheet.shiftMinutes.get(emp.id) ?? 510;
  const shiftLabel = shift ? `${minutesToHhmm(shift.startMin)} – ${minutesToHhmm(shift.endMin)}` : "09:00 – 17:30";
  // In, Out, In, Out … by order (REQ-016), in one pass (REQ-018): only time between a check-in and its check-out counts.
  const summary = todaySummary(punches, cell, { minutes: shiftMinutes, earnsOt: can.overtime && sheet.otCategoryIds.has(emp.categoryId) });
  const tl = summary.timeline;
  const lastOut = tl.length % 2 === 0 ? tl[tl.length - 1]?.at : tl[tl.length - 2]?.at;
  const waiting = can.managers ? await pendingForManager(db, emp) : [];
  // The timer shows a note instead on a leave, comp-off or on-duty day, or an off day without punches.
  const dayNote = dayNoteOf(cell);
  const canRegulariseToday = can.requests.regularise && !!cell && !cell.blank && punches.length >= 2 && regulariseProblem(cell, shiftMinutes) === null;

  // "Missed a punch? Fix it" (REQ-019 #9), from the month already loaded here.
  const fixDay = can.requests.punch_fix
    ? punchFixLinkDay(row?.values() ?? [], { today, todayPunches: punches.length, nowMin: istMinutes(new Date()), shiftStartMin: shift?.startMin ?? 540, weekAgo: addDays(today, -7) })
    : null;

  const hour = Math.floor(istMinutes(new Date()) / 60);
  const hello = hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 17 ? "Good afternoon" : hour >= 17 && hour < 22 ? "Good evening" : "Hello";
  const worked = t.present + t.absent + t.leave + t.comp_off + t.on_duty;

  return (
    <main className="px-4 pt-5 pb-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
      {/* Laptop (REQ-022 #4): today on the left, the month's tiles on the right; same source order as the phone. */}
      <div className="min-w-0">
      <TodayCard
        now={Date.now()}
        data={{
          chips: timelineChips(tl),
          ins: summary.ins,
          outs: summary.outs,
          closedMin: summary.closedMin,
          openSince: summary.openIn?.toISOString() ?? null,
          breakMin: summary.breakMin,
          shiftMinutes,
          shiftLabel,
          lateMin: summary.lateMin,
          earlyMin: summary.earlyMin,
          overtimeMin: summary.otMin,
          note: punches.length ? (cell?.regularised ? "Regularised today" : null) : dayNote,
          regulariseHref: canRegulariseToday ? `/m/requests/new?type=regularise&d=${today}` : null,
          fixHref: fixDay ? `/m/requests/new?type=punch_fix&d=${fixDay}` : null,
        }}
        header={
          <>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-white/70">{dateLabel(today)}</div>
                  <h1 className="mt-0.5 truncate text-[1.45rem] leading-tight font-semibold tracking-[-0.02em]">
                    {hello}, {emp.name.split(" ")[0]}
                  </h1>
                  <div className="mt-1 flex items-center gap-1 text-[12.5px] text-white/75">
                    <MapPin aria-hidden className="size-3.5" />
                    {emp.code} · {unit.name}
                  </div>
                </div>
                <span className="rounded-full bg-white/15 p-0.5 ring-1 ring-white/25">
                  <Avatar name={emp.name} size={48} />
                </span>
              </div>
          </>
        }
        footer={
          <>
              <div className="mt-3 grid grid-cols-3 divide-x divide-white/15 rounded-2xl bg-white/10 py-3 text-center ring-1 ring-white/15 backdrop-blur">
                <div>
                  <div className="text-[11px] font-medium tracking-wide text-white/65 uppercase">In</div>
                  <div className="num mt-0.5 text-lg font-semibold">{hhmm(tl[0]?.at)}</div>
                </div>
                <div>
                  <div className="text-[11px] font-medium tracking-wide text-white/65 uppercase">Out</div>
                  <div className="num mt-0.5 text-lg font-semibold">{summary.openIn ? "—" : hhmm(lastOut)}</div>
                </div>
                <div className="px-1">
                  <div className="text-[11px] font-medium tracking-wide text-white/65 uppercase">Today</div>
                  <div className="mt-1">{cell && !cell.blank ? <StatusPill status={cell.status} offReason={cell.offReason} leaveCode={cell.leaveCode} regularised={cell.regularised} /> : "—"}</div>
                </div>
              </div>
          </>
        }
      />

      <div className="mt-4">
        <Flash ok={q("ok")} err={q("err")} />
      </div>

      {waiting.length ? (
        <Link href="/m/team" className="card rise mb-4 flex items-center gap-3 p-3.5 ring-1 ring-status-warning/30 transition hover:bg-muted/40 active:scale-[0.99]">
          <span className="flex -space-x-2">
            {waiting.slice(0, 3).map((w) => (
              <span key={w.entry.id} className="rounded-full ring-2 ring-card">
                <Avatar name={w.employee.name} size={32} />
              </span>
            ))}
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-[14px] font-semibold">
              {waiting.length} request{waiting.length === 1 ? "" : "s"} waiting for you
            </span>
            <span className="block truncate text-xs text-muted-foreground">From your team · approve or reject</span>
          </span>
          <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
        </Link>
      ) : null}

      {can.checkin ? (
        <div className="rise">
          <CheckInButton label={tl.length % 2 === 0 ? "Check in" : "Check out"} action={phonePunchAction} />
          <p className="mt-2.5 px-1 text-xs leading-relaxed text-muted-foreground">
            Works within {unit.radiusM} m of {unit.name}. Your location is checked only when you press the button.
            {tl.length > 0 ? " Check out for a break and check in again: only the time between a check-in and its check-out counts." : ""}
          </p>
        </div>
      ) : (
        <div className="card rise flex items-start gap-3 p-4 text-[13.5px]">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-status-info-soft text-status-info">
            <ScanFace aria-hidden className="size-[18px]" />
          </span>
          <p className="text-foreground/85">Your attendance is taken by the face device at {unit.name}. Here you can see your days.</p>
        </div>
      )}
      </div>

      <div className="min-w-0">
      <h2 className="eyebrow mt-7 mb-2.5 px-1 lg:mt-0">Your month</h2>
      <nav className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-2">
        <Tile
          href="/m/attendance"
          icon={CalendarDays}
          tone="success"
          wide
          value={`${t.present} / ${worked || 0}`}
          title={`${monthLabel(month)} attendance`}
          hint={`${t.present} present · ${t.absent} absent · ${t.leave + t.comp_off + t.on_duty} leave/CO/OD`}
        />
        {can.overtime ? <Tile href="/m/attendance" icon={Timer} tone="warning" title="Overtime this month" value={duration(t.otMin)} /> : null}
        {can.leave ? (
          <Tile
            href="/m/leave"
            icon={Palmtree}
            tone="info"
            title="Leave balance"
            hint={
              [...leaveRows.filter((r) => r.tracked).map((r) => `${r.type.code} ${n(r.balance)}`), ...(compOff ? [`CO ${n(compOff.balance)}`] : [])].join(" · ") || "No leave types"
            }
          />
        ) : null}
        {can.payslips ? <Tile href="/m/payslips" icon={Wallet} tone="primary" title="My payslips" hint="Download as PDF" /> : null}
        {can.documents ? <Tile href="/m/documents" icon={FileText} tone="teal" title="My documents" hint="Kept safe by HR" /> : null}
        <Tile
          href="/m/holidays"
          icon={PartyPopper}
          tone="progress"
          title="Holidays"
          hint={nextHoliday ? `Next: ${nextHoliday.name}, ${dateLabel(nextHoliday.date)}` : "None in the next 4 months"}
        />
      </nav>
      </div>
    </main>
  );
}
