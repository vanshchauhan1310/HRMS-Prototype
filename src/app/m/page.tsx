import { and, asc, eq, gte, isNull, lte, or } from "drizzle-orm";
import Link from "next/link";
import { CalendarDays, ChevronRight, FileText, MapPin, PartyPopper, Palmtree, ScanFace, Timer, Wallet } from "lucide-react";
import { db } from "@/db";
import { holidays, shifts } from "@/db/schema";
import { CheckInButton, WorkTimer } from "@/components/client";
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
  const waiting = can.managers ? await pendingForManager(db, emp) : [];
  // The timer shows a note instead on a leave, comp-off or on-duty day, or an off day without punches.
  const dayNote =
    cell && !cell.blank
      ? cell.status === "leave"
        ? `On leave today${cell.leaveCode ? ` (${cell.leaveCode})` : ""}`
        : cell.status === "comp_off"
          ? "Comp-off today"
          : cell.status === "on_duty"
            ? "On duty today"
            : cell.status === "off"
              ? cell.offReason === "holiday"
                ? "Holiday today"
                : "Weekly off today"
              : null
      : null;
  const canRegulariseToday = can.requests.regularise && !!cell && !cell.blank && punches.length >= 2 && regulariseProblem(cell, shiftMinutes) === null;

  const hour = Math.floor(istMinutes(new Date()) / 60);
  const hello = hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 17 ? "Good afternoon" : hour >= 17 && hour < 22 ? "Good evening" : "Hello";
  const worked = t.present + t.absent + t.leave + t.comp_off + t.on_duty;

  return (
    <main className="px-4 pt-5 pb-4">
      <section className="rise brand-surface relative overflow-hidden rounded-[1.6rem] p-5 text-white shadow-glow">
        <div className="brand-grid pointer-events-none absolute inset-0" />
        <div className="relative">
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
        <WorkTimer
          inAt={punches[0]?.toISOString() ?? null}
          outAt={punches.length > 1 ? punches[punches.length - 1].toISOString() : null}
          shiftMinutes={shiftMinutes}
          shiftLabel={shiftLabel}
          now={Date.now()}
          note={punches.length ? (cell?.regularised ? "Regularised today" : null) : dayNote}
          regulariseHref={canRegulariseToday ? `/m/requests/new?type=regularise&d=${today}` : null}
        />
        <div className="mt-3 grid grid-cols-3 divide-x divide-white/15 rounded-2xl bg-white/10 py-3 text-center ring-1 ring-white/15 backdrop-blur">
          <div>
            <div className="text-[11px] font-medium tracking-wide text-white/65 uppercase">In</div>
            <div className="num mt-0.5 text-lg font-semibold">{hhmm(punches[0])}</div>
          </div>
          <div>
            <div className="text-[11px] font-medium tracking-wide text-white/65 uppercase">Out</div>
            <div className="num mt-0.5 text-lg font-semibold">{punches.length > 1 ? hhmm(punches[punches.length - 1]) : "—"}</div>
          </div>
          <div className="px-1">
            <div className="text-[11px] font-medium tracking-wide text-white/65 uppercase">Today</div>
            <div className="mt-1">{cell && !cell.blank ? <StatusPill status={cell.status} offReason={cell.offReason} leaveCode={cell.leaveCode} regularised={cell.regularised} /> : "—"}</div>
          </div>
        </div>
        </div>
      </section>

      <div className="mt-4">
        <Flash ok={q("ok")} err={q("err")} />
      </div>

      {waiting.length ? (
        <Link href="/m/team" className="card rise mb-4 flex items-center gap-3 p-3.5 ring-1 ring-status-warning/30 transition active:scale-[0.99]">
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
          <CheckInButton label={punches.length === 0 ? "Check in" : "Check out"} />
          <p className="mt-2.5 px-1 text-xs leading-relaxed text-muted-foreground">
            Works within {unit.radiusM} m of {unit.name}. Your location is checked only when you press the button.
            {punches.length > 0 ? " Pressing again later moves your out-time." : ""}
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

      <h2 className="eyebrow mt-7 mb-2.5 px-1">Your month</h2>
      <nav className="grid grid-cols-2 gap-3">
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
    </main>
  );
}
