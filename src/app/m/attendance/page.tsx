import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { db } from "@/db";
import { STATUS_TONE } from "@/components/ui";
import { loadSheet, totalsOf } from "@/lib/attendance";
import { readParams, type SearchParams } from "@/lib/params";
import { regulariseProblem, STATUS_LABEL, statusCode } from "@/lib/rules";
import { requireEmployee } from "@/lib/session";
import { dayName, duration, hhmm, isMonth, monthDays, monthLabel, monthOf, shiftMonth, weekday } from "@/lib/time";

export default async function MyAttendance({ searchParams }: { searchParams: SearchParams }) {
  const { employee: emp, today, tenant, can } = await requireEmployee();
  const q = await readParams(searchParams);
  const thisMonth = monthOf(today);
  const m = q("month");
  const month = isMonth(m) && m <= thisMonth ? m : thisMonth;
  const days = monthDays(month);
  const sheet = await loadSheet(db, { tenantId: tenant.id, unitIds: [emp.unitId], from: days[0], to: days[days.length - 1], today, employeeIds: [emp.id] });
  const row = sheet.cells.get(emp.id);
  const t = totalsOf(row);
  const lead = weekday(days[0]);
  const shift = sheet.shiftMinutes.get(emp.id) ?? 510;

  return (
    <main className="px-4 pt-5 pb-4">
      <div className="mb-4 flex items-center justify-between">
        <Link className="btn size-10 rounded-full px-0" href={`/m/attendance?month=${shiftMonth(month, -1)}`} aria-label="Previous month">
          <ChevronLeft aria-hidden className="size-4" />
        </Link>
        <div className="text-center">
          <div className="eyebrow">My attendance</div>
          <h1 className="text-xl font-semibold tracking-[-0.02em]">{monthLabel(month)}</h1>
        </div>
        {month < thisMonth ? (
          <Link className="btn size-10 rounded-full px-0" href={`/m/attendance?month=${shiftMonth(month, 1)}`} aria-label="Next month">
            <ChevronRight aria-hidden className="size-4" />
          </Link>
        ) : (
          <span className="size-10" />
        )}
      </div>
      <div className="card rise grid grid-cols-7 gap-1.5 p-3 text-center text-xs">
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
          const tone = !c || c.blank ? "bg-muted text-muted-foreground" : c.missingPunch ? "bg-status-danger-soft text-status-danger" : STATUS_TONE[c.status];
          return (
            <div key={d} className={`rounded-lg py-1.5 ${tone} ${d === today ? "ring-2 ring-primary ring-offset-1 ring-offset-card" : ""}`}>
              <div className="num font-semibold">{Number(d.slice(8))}</div>
              <div className="text-[10px]">{c && !c.blank ? (c.missingPunch ? "P!" : statusCode(c)) : ""}</div>
            </div>
          );
        })}
      </div>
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
        {can.overtime ? (
          <div className="col-span-3 !border-l-0 border-t border-border pt-3">
            <span className="num font-semibold text-status-warning">{duration(t.otMin)}</span> <span className="text-xs text-muted-foreground">overtime this month</span>
          </div>
        ) : null}
      </div>
      <h2 className="mt-7 mb-2.5 px-1 text-[13px] font-semibold text-muted-foreground">Days</h2>
      <ul className="card rise divide-y divide-border text-sm">
        {[...days]
          .reverse()
          .map((d) => row?.get(d))
          .filter((c): c is NonNullable<typeof c> => !!c && !c.blank)
          .map((c) => (
            <li key={c.date}>
              <Link href={`/m/attendance/day?d=${c.date}`} className="flex items-center justify-between gap-2 px-4 py-2.5 transition active:bg-muted">
                <span className="w-14">
                  <span className="num font-semibold">{c.date.slice(8)}</span> <span className="text-xs text-muted-foreground">{dayName(c.date)}</span>
                </span>
                <span className="num flex-1 text-muted-foreground">
                  {c.inAt ? `${hhmm(c.inAt)} – ${hhmm(c.outAt)}` : ""}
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
    </main>
  );
}
