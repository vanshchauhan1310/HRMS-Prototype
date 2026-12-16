import { and, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { CalendarDays, CheckCheck, MessageSquareText, Phone } from "lucide-react";
import { decideTeamRequestAction } from "@/app/actions/phone";
import { db } from "@/db";
import { employees, entries, leaveTypes } from "@/db/schema";
import { PhoneHeader } from "@/components/phone";
import { DecideForms, KindChip, RequestStatus } from "@/components/requests";
import { Avatar, Flash, StatusPill } from "@/components/ui";
import { loadSheet } from "@/lib/attendance";
import { loadCompOff } from "@/lib/compoff";
import { readParams, type SearchParams } from "@/lib/params";
import { directReports } from "@/lib/people";
import { pendingForManager, punchesLine, punchFixFacts, requestDates } from "@/lib/requests";
import { requireEmployee } from "@/lib/session";
import { ago, duration, hhmm } from "@/lib/time";

export default async function MyTeam({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireEmployee();
  const { employee: me, today, tenant, can } = ctx;
  if (!can.managers) notFound();
  const team = await directReports(db, tenant.id, me.id);
  if (team.length === 0) notFound();
  const q = await readParams(searchParams);
  const waiting = await pendingForManager(db, me);

  // Today for each member, and the punches behind a regularisation or claim, from one sheet.
  const unitIds = [...new Set(team.map((t) => t.unitId))];
  const sheet = await loadSheet(db, { tenantId: tenant.id, unitIds, from: today, to: today, today, employeeIds: team.map((t) => t.id) });
  const factDays = waiting.filter((w) => w.entry.type === "regularise" || w.entry.type === "comp_off_claim");
  const facts = new Map<string, { inAt: Date | null; outAt: Date | null; workedMin: number; shift: number }>();
  for (const w of factDays) {
    const s = await loadSheet(db, { tenantId: tenant.id, unitIds: [w.employee.unitId], from: w.entry.fromDate, to: w.entry.fromDate, today, employeeIds: [w.employee.id] });
    const c = s.cells.get(w.employee.id)?.get(w.entry.fromDate);
    if (c) facts.set(w.entry.id, { inAt: c.inAt, outAt: c.outAt, workedMin: c.workedMin, shift: s.shiftMinutes.get(w.employee.id) ?? 510 });
  }
  const fixFacts = await punchFixFacts(
    db,
    tenant.id,
    waiting.filter((w) => w.entry.type === "punch_fix").map((w) => ({ id: w.entry.id, employeeId: w.employee.id, fromDate: w.entry.fromDate, punchAt: w.entry.punchAt })),
  );
  const coIds = new Set(waiting.filter((w) => w.entry.type === "comp_off").map((w) => w.employee.id));
  const compOff = await loadCompOff(db, tenant.id, team.filter((t) => coIds.has(t.id)), ctx.features);
  const decided = await db
    .select({ e: entries, name: employees.name, code: leaveTypes.code })
    .from(entries)
    .innerJoin(employees, eq(employees.id, entries.employeeId))
    .leftJoin(leaveTypes, eq(leaveTypes.id, entries.leaveTypeId))
    .where(and(eq(entries.tenantId, tenant.id), eq(entries.decidedByEmployeeId, me.id)))
    .orderBy(desc(entries.decidedAt))
    .limit(8);
  const inToday = team.filter((t) => {
    const c = sheet.cells.get(t.id)?.get(today);
    return c && !c.blank && c.status === "present";
  }).length;

  return (
    <main className="px-4 pt-5 pb-4">
      <PhoneHeader title="My team" sub={`${team.length} ${team.length === 1 ? "person reports" : "people report"} to you · ${inToday} in today`} />
      <Flash ok={q("ok")} err={q("err")} />

      <h2 className="eyebrow mb-2.5 px-1">Waiting for you</h2>
      {waiting.length === 0 ? (
        <div className="card rise flex items-center gap-3 p-4 text-sm text-muted-foreground">
          <span className="grid size-9 place-items-center rounded-xl bg-status-success-soft text-status-success">
            <CheckCheck aria-hidden className="size-[18px]" />
          </span>
          All caught up. New requests from your team show here.
        </div>
      ) : (
        <ul className="space-y-3 lg:grid lg:grid-cols-2 lg:items-start lg:gap-3 lg:space-y-0">
          {waiting.map((w) => {
            const f = facts.get(w.entry.id);
            const co = w.entry.type === "comp_off" ? compOff.get(w.employee.id) : undefined;
            const fix = fixFacts.get(w.entry.id);
            return (
              <li key={w.entry.id} className="card rise relative min-w-0 p-4 has-[details[open]]:z-20">
                <div className="flex items-start gap-3">
                  <Avatar name={w.employee.name} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 leading-tight">
                        <div className="truncate text-[14.5px] font-semibold">{w.employee.name}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {w.employee.designation || w.employee.code} · {ago(w.entry.createdAt)}
                        </div>
                      </div>
                      <KindChip type={w.entry.type} leaveCode={w.leaveCode} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <CalendarDays aria-hidden className="size-3.5 text-muted-foreground" />
                        {requestDates(w.entry)}
                      </span>
                      {f ? (
                        <span className="num text-xs text-muted-foreground">
                          In {hhmm(f.inAt)} · Out {f.outAt ? hhmm(f.outAt) : w.entry.fromDate === today ? "still in" : "missing"}
                          {w.entry.type === "regularise" && f.outAt ? ` · ${duration(f.workedMin)} of ${duration(f.shift)}` : ""}
                        </span>
                      ) : null}
                      {fix ? (
                        <span className="num text-xs">
                          <span className="font-semibold text-status-warning">
                            add {fix.add} at {fix.time}
                          </span>{" "}
                          <span className="text-muted-foreground">· now: {punchesLine(fix.now)}</span>
                        </span>
                      ) : null}
                      {co ? <span className="num text-xs text-status-progress">Balance {co.balance}</span> : null}
                    </div>
                    <div className="mt-1.5 flex items-start gap-1.5 text-[13px] text-muted-foreground">
                      <MessageSquareText aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                      <span className="min-w-0 break-words">“{w.entry.note}”</span>
                    </div>
                  </div>
                </div>
                <DecideForms action={decideTeamRequestAction} entryId={w.entry.id} back="/m/team" layout="stack" />
              </li>
            );
          })}
        </ul>
      )}

      <h2 className="eyebrow mt-7 mb-2.5 px-1">Team today</h2>
      <ul className="card rise divide-y divide-border">
        {team.map((t) => {
          const c = sheet.cells.get(t.id)?.get(today);
          return (
            <li key={t.id} className="flex items-center gap-3 px-4 py-3">
              <Avatar name={t.name} size={36} />
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-[14px] font-semibold">{t.name}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {t.designation || t.code}
                  {c?.inAt ? ` · in ${hhmm(c.inAt)}` : ""}
                </div>
              </div>
              {c && !c.blank ? <StatusPill status={c.status} offReason={c.offReason} leaveCode={c.leaveCode} regularised={c.regularised} /> : null}
              {t.mobile ? (
                <a href={`tel:${t.mobile}`} aria-label={`Call ${t.name}`} className="hit grid size-9 shrink-0 place-items-center rounded-full bg-muted text-foreground/70 transition hover:bg-accent hover:text-foreground active:scale-95">
                  <Phone aria-hidden className="size-4" />
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>

      {decided.length ? (
        <>
          <h2 className="eyebrow mt-7 mb-2.5 px-1">Decided by you</h2>
          <ul className="card rise divide-y divide-border text-sm">
            {decided.map((d) => (
              <li key={d.e.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                <span className="min-w-0 truncate">
                  <span className="font-medium">{d.name.split(" ")[0]}</span> <span className="text-muted-foreground">· {requestDates(d.e)}</span>
                </span>
                <RequestStatus status={d.e.status} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="mt-3 px-1 text-xs text-muted-foreground">If you are away, HR can approve or reject your team&apos;s requests.</p>
    </main>
  );
}
