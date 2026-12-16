import { inArray } from "drizzle-orm";
import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";
import { lockMonthAction, reopenMonthAction, verifyMonthAction } from "@/app/actions/hr";
import { db } from "@/db";
import { users } from "@/db/schema";
import { FilterBar, MonthInput, UnitSelect } from "@/components/filters";
import { Empty, Flash, MonthBadge, PageHeader, STATUS_TONE } from "@/components/ui";
import { loadSheet, totalsOf } from "@/lib/attendance";
import { getMonthLock } from "@/lib/months";
import { qs, readParams, type SearchParams } from "@/lib/params";
import { statusCode } from "@/lib/rules";
import { canSeeUnit } from "@/lib/scope";
import { requireHr } from "@/lib/session";
import { dayName, isMonth, monthDays, monthLabel, monthOf, shiftMonth } from "@/lib/time";

export default async function RegisterPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  if (ctx.units.length === 0) return <Empty>You have no unit yet. Ask an HR Admin.</Empty>;
  const unitId = canSeeUnit(ctx.allowed, q("unit")) ? q("unit")! : ctx.units[0].id;
  const unit = ctx.units.find((u) => u.id === unitId)!;
  const thisMonth = monthOf(ctx.today);
  const m = q("month");
  const month = isMonth(m) && m <= thisMonth ? m : thisMonth;
  const days = monthDays(month);
  const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds: [unitId], from: days[0], to: days[days.length - 1], today: ctx.today });
  const lock = await getMonthLock(db, ctx.tenantId, unitId, month);
  const state = lock?.status ?? "open";
  const names = new Map<string, string>();
  const ids = [lock?.verifiedBy, lock?.lockedBy].filter((x): x is string => !!x);
  if (ids.length) for (const u of await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))) names.set(u.id, u.name);

  let missing = 0;
  for (const row of sheet.cells.values()) missing += totalsOf(row).missing;
  const ended = month < thisMonth;
  const back = `/register${qs({ unit: unitId, month })}`;
  const when = (d: Date | null | undefined) => (d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "");

  return (
    <>
      <PageHeader
        title="Month register"
        subtitle={
          <>
            {unit.name} · {monthLabel(month)} <MonthBadge state={state} />
          </>
        }
        actions={
          <>
            <Link className="btn" href={`/register${qs({ unit: unitId, month: shiftMonth(month, -1) })}`}>
              ‹ {monthLabel(shiftMonth(month, -1))}
            </Link>
            {month < thisMonth ? (
              <Link className="btn" href={`/register${qs({ unit: unitId, month: shiftMonth(month, 1) })}`}>
                {monthLabel(shiftMonth(month, 1))} ›
              </Link>
            ) : null}
            <a className="btn" href={`/api/export/register${qs({ unit: unitId, month })}`}>
              Download Excel
            </a>
          </>
        }
      />
      <Flash ok={q("ok")} err={q("err")} />
      <FilterBar>
        <UnitSelect units={ctx.units} value={unitId} />
        <MonthInput value={month} max={thisMonth} />
      </FilterBar>

      <div className="card rise mb-5 flex flex-wrap items-center gap-x-6 gap-y-3 p-4 text-sm">
        <ol className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["open", "Fix"],
              ["verified", "Verify (Unit HR)"],
              ["locked", "Lock (HR Admin)"],
            ] as const
          ).map(([k, label], i, all) => {
            const at = all.findIndex(([x]) => x === state);
            const done = i < at || state === "locked";
            const current = i === at && state !== "locked";
            return (
              <li key={k} className="flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-2 rounded-full py-1 pr-3 pl-1 text-[13px] font-semibold ${
                    current ? "bg-primary text-primary-foreground shadow-[0_2px_8px_oklch(0.51_0.2_268/0.3)]" : done ? "bg-status-success-soft text-status-success" : "bg-muted text-muted-foreground"
                  }`}
                >
                  <span className={`grid size-5 place-items-center rounded-full text-[11px] ${current ? "bg-white/20" : done ? "bg-status-success text-white" : "bg-card ring-1 ring-border"}`}>
                    {done ? <Check aria-hidden className="size-3" strokeWidth={3} /> : i + 1}
                  </span>
                  {i + 1}. {label}
                </span>
                {i < all.length - 1 ? <ChevronRight aria-hidden className="size-4 text-muted-foreground/50" /> : null}
              </li>
            );
          })}
        </ol>
        <div className="text-muted-foreground">
          {lock?.verifiedAt ? `Verified by ${names.get(lock.verifiedBy ?? "") ?? "—"}, ${when(lock.verifiedAt)}. ` : ""}
          {lock?.lockedAt ? `Locked by ${names.get(lock.lockedBy ?? "") ?? "—"}, ${when(lock.lockedAt)}.` : ""}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {state === "open" ? (
            <form action={verifyMonthAction} className="flex items-center gap-2">
              <input type="hidden" name="unitId" value={unitId} />
              <input type="hidden" name="month" value={month} />
              <input type="hidden" name="back" value={back} />
              {!ended ? (
                <span className="text-xs text-muted-foreground">Verify after the month ends.</span>
              ) : missing ? (
                <span className="text-xs font-bold text-status-danger">
                  {missing} missing punch{missing === 1 ? "" : "es"} to fix first
                </span>
              ) : null}
              <button className="btn-primary" disabled={!ended || missing > 0}>
                Verify month
              </button>
            </form>
          ) : null}
          {state === "verified" && ctx.isAdmin ? (
            <form action={lockMonthAction}>
              <input type="hidden" name="unitId" value={unitId} />
              <input type="hidden" name="month" value={month} />
              <input type="hidden" name="back" value={back} />
              <button className="btn-primary">Lock month</button>
            </form>
          ) : null}
          {state === "verified" && !ctx.isAdmin ? <span className="text-xs text-muted-foreground">Waiting for an HR Admin to lock.</span> : null}
          {state !== "open" && ctx.isAdmin ? (
            <form action={reopenMonthAction} className="flex items-center gap-1.5">
              <input type="hidden" name="unitId" value={unitId} />
              <input type="hidden" name="month" value={month} />
              <input type="hidden" name="back" value={back} />
              <input name="reason" required minLength={3} placeholder="Reason to reopen" className="input w-44 text-xs" />
              <button className="btn-danger">Reopen</button>
            </form>
          ) : null}
        </div>
      </div>

      {sheet.employees.length === 0 ? (
        <Empty>No employees in this unit.</Empty>
      ) : (
        <div className="card rise overflow-x-auto">
          <table className="w-max min-w-full border-separate border-spacing-0 text-xs">
            <thead>
              <tr className="text-muted-foreground">
                <th className="sticky left-0 z-10 border-b border-border bg-muted px-3 py-2.5 text-left text-[11px] font-semibold tracking-[0.06em] uppercase">Employee</th>
                {days.map((d) => (
                  <th key={d} className={`w-8 border-b border-border bg-muted px-0.5 py-1.5 text-center font-semibold ${d === ctx.today ? "text-primary" : ""}`}>
                    <div>{Number(d.slice(8))}</div>
                    <div className="font-normal">{dayName(d).slice(0, 2)}</div>
                  </th>
                ))}
                {["P", "A", "L", "CO", "OD", "Miss", "Late", "Early"].map((h) => (
                  <th key={h} className="w-9 border-b border-border bg-muted px-1 py-2 text-center font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.employees.map((e) => {
                const row = sheet.cells.get(e.id)!;
                const t = totalsOf(row);
                return (
                  <tr key={e.id} className="group">
                    <td className="sticky left-0 z-10 border-b border-border/70 bg-card px-3 py-1.5 whitespace-nowrap group-hover:bg-muted">
                      <span className="font-semibold">{e.name}</span> <span className="text-muted-foreground">{e.code}</span>
                    </td>
                    {days.map((d) => {
                      const c = row.get(d)!;
                      if (c.blank) return <td key={d} className="border-b border-border/70 px-0.5 py-0.5" />;
                      const code = c.missingPunch ? "P!" : statusCode(c);
                      const tone = c.missingPunch ? "bg-status-danger-soft text-status-danger ring-1 ring-status-danger/60" : STATUS_TONE[c.status];
                      const late = c.lateMin ?? 0;
                      const early = c.earlyMin ?? 0;
                      const title = [e.name, d, late > 0 ? `Late ${late} min` : "", early > 0 ? `Left early ${early} min` : ""].filter(Boolean).join(" · ");
                      return (
                        <td key={d} className="border-b border-border/70 px-0.5 py-0.5 text-center">
                          <a
                            href={`/attendance/day${qs({ e: e.id, d })}`}
                            title={title}
                            className={`relative block rounded-md px-0.5 py-1 font-semibold transition hover:scale-110 hover:shadow-card ${tone}`}
                          >
                            {code}
                            {late > 0 || early > 0 ? <span aria-hidden className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-status-warning" /> : null}
                          </a>
                        </td>
                      );
                    })}
                    <td className="num border-b border-border/70 text-center font-semibold text-status-success">{t.present}</td>
                    <td className="num border-b border-border/70 text-center">{t.absent}</td>
                    <td className="num border-b border-border/70 text-center">{t.leave}</td>
                    <td className="num border-b border-border/70 text-center">{t.comp_off}</td>
                    <td className="num border-b border-border/70 text-center">{t.on_duty}</td>
                    <td className={`num border-b border-border/70 text-center ${t.missing ? "font-semibold text-status-danger" : "text-muted-foreground"}`}>{t.missing}</td>
                    <td className={`num border-b border-border/70 text-center ${t.late ? "font-semibold text-status-warning" : "text-muted-foreground"}`}>{t.late}</td>
                    <td className={`num border-b border-border/70 text-center ${t.early ? "font-semibold text-status-warning" : "text-muted-foreground"}`}>{t.early}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        P Present · A Absent · {ctx.features.leave ? "PL, CL, SL … Leave by type" : "L Leave"} · CO Comp-Off · OD On-Duty · WO Weekly off · H Holiday ·{" "}
        <span className="font-bold text-status-danger">P!</span> Missing punch ·{" "}
        <span className="font-bold text-status-warning">•</span> Late or left early (more than {ctx.settings.graceMin} min past the shift start or before its end). Click a day to open it.
      </p>
    </>
  );
}

