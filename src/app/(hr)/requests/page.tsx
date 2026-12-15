import { and, asc, desc, eq, inArray, ne, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlarmClock, CalendarDays, Inbox, MessageSquareText, ShieldCheck, UserRoundCheck } from "lucide-react";
import { decideRequestAction } from "@/app/actions/hr";
import { db } from "@/db";
import { employees, entries, leaveTypes, users, type EntryType } from "@/db/schema";
import { DecideForms, KindChip, RequestStatus } from "@/components/requests";
import { Avatar, Badge, Empty, Flash, PageHeader, Person } from "@/components/ui";
import { loadSheet } from "@/lib/attendance";
import { loadCompOff } from "@/lib/compoff";
import { readParams, type SearchParams } from "@/lib/params";
import { anyRequests, requestDates } from "@/lib/requests";
import { ENTRY_LABEL } from "@/lib/rules";
import { requireHr } from "@/lib/session";
import { ago, dateLabel, duration, hhmm } from "@/lib/time";

const when = (d: Date | null) => (d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "");
/** A manager who hasn't answered in this long is flagged for HR */
const OVERDUE_HOURS = 48;

const TABS: { key: string; label: string; types: EntryType[] }[] = [
  { key: "all", label: "All", types: ["leave", "comp_off", "comp_off_claim", "on_duty", "regularise"] },
  { key: "leave", label: "Leave", types: ["leave"] },
  { key: "comp_off", label: "Comp-off", types: ["comp_off", "comp_off_claim"] },
  { key: "on_duty", label: "On-duty", types: ["on_duty"] },
  { key: "regularise", label: "Regularisation", types: ["regularise"] },
];

export default async function RequestsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHr();
  if (!anyRequests(ctx.features)) notFound();
  const q = await readParams(searchParams);
  const tab = TABS.find((t) => t.key === (q("type") === "comp_off_claim" ? "comp_off" : q("type"))) ?? TABS[0];
  const scope = inArray(employees.unitId, ctx.allowed.length ? ctx.allowed : ["00000000-0000-0000-0000-000000000000"]);
  const base: SQL = and(eq(entries.tenantId, ctx.tenantId), eq(entries.source, "employee"), scope)!;
  const manager = alias(employees, "manager");
  const decider = alias(employees, "decider");
  const cols = {
    e: entries,
    name: employees.name,
    code: employees.code,
    unitId: employees.unitId,
    designation: employees.designation,
    leave: leaveTypes.code,
    managerId: manager.id,
    managerName: manager.name,
    managerActive: manager.active,
    hrName: users.name,
    deciderName: decider.name,
  };
  const query = () =>
    db
      .select(cols)
      .from(entries)
      .innerJoin(employees, eq(employees.id, entries.employeeId))
      .leftJoin(manager, eq(manager.id, employees.managerId))
      .leftJoin(leaveTypes, eq(leaveTypes.id, entries.leaveTypeId))
      .leftJoin(users, eq(users.id, entries.decidedBy))
      .leftJoin(decider, eq(decider.id, entries.decidedByEmployeeId));
  const allPending = await query().where(and(base, eq(entries.status, "pending"))).orderBy(asc(entries.createdAt));
  const pending = allPending.filter((r) => tab.types.includes(r.e.type));
  const done = await query()
    .where(and(base, ne(entries.status, "pending"), inArray(entries.type, tab.types)))
    .orderBy(desc(entries.decidedAt))
    .limit(25);
  const unitName = new Map(ctx.units.map((u) => [u.id, u.name]));
  const managersOn = ctx.features.managers;
  const waitsForManager = (r: (typeof allPending)[number]) => managersOn && !!r.managerId && r.managerActive === true;

  // Facts that help decide: the day's punches for a regularisation or a claim, the balance for a comp-off.
  const dayKeys = pending.filter((r) => r.e.type === "regularise" || r.e.type === "comp_off_claim");
  const dayFacts = new Map<string, { inAt: Date | null; outAt: Date | null; workedMin: number; shift: number }>();
  for (const r of dayKeys) {
    const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds: [r.unitId], from: r.e.fromDate, to: r.e.fromDate, today: ctx.today, employeeIds: [r.e.employeeId] });
    const c = sheet.cells.get(r.e.employeeId)?.get(r.e.fromDate);
    if (c) dayFacts.set(r.e.id, { inAt: c.inAt, outAt: c.outAt, workedMin: c.workedMin, shift: sheet.shiftMinutes.get(r.e.employeeId) ?? 510 });
  }
  const coEmpIds = [...new Set(pending.filter((r) => r.e.type === "comp_off").map((r) => r.e.employeeId))];
  const coEmps = coEmpIds.length ? await db.select().from(employees).where(inArray(employees.id, coEmpIds)) : [];
  const compOff = await loadCompOff(db, ctx.tenantId, coEmps, ctx.features);
  const count = (t: (typeof TABS)[number]) => allPending.filter((r) => t.types.includes(r.e.type)).length;
  const forManagers = allPending.filter(waitsForManager).length;

  return (
    <>
      <PageHeader
        eyebrow="Approvals"
        title="Requests"
        subtitle={
          managersOn
            ? `${allPending.length} waiting · employees ask on the phone; each request goes to their reporting manager first. You can decide any of them.`
            : `${allPending.length} waiting · employees send these from the phone app`
        }
        actions={
          managersOn ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-card">
              <ShieldCheck aria-hidden className="size-3.5 text-primary" />
              HR can decide for any manager
            </span>
          ) : null
        }
      />
      <Flash ok={q("ok")} err={q("err")} />
      <nav className="rise mb-5 flex flex-wrap items-center gap-1.5" aria-label="Request kinds">
        {TABS.map((t) => {
          const n = count(t);
          const active = t.key === tab.key;
          return (
            <Link
              key={t.key}
              href={t.key === "all" ? "/requests" : `/requests?type=${t.key}`}
              aria-current={active ? "page" : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium transition ${
                active ? "bg-foreground text-white shadow-card" : "border border-border bg-card text-foreground/80 hover:border-border-strong"
              }`}
            >
              {t.label}
              {n ? <span className={`num rounded-full px-1.5 text-[11px] font-semibold ${active ? "bg-white/20" : "bg-status-warning-soft text-status-warning"}`}>{n}</span> : null}
            </Link>
          );
        })}
        {managersOn && forManagers ? (
          <span className="ml-auto text-xs text-muted-foreground">
            {forManagers} with managers · {allPending.length - forManagers} with HR
          </span>
        ) : null}
      </nav>

      {pending.length === 0 ? (
        <Empty icon={Inbox}>No {tab.key === "all" ? "" : `${tab.label.toLowerCase()} `}requests waiting. You are all caught up.</Empty>
      ) : (
        <div className="space-y-3">
          {pending.map((r) => {
            const withManager = waitsForManager(r);
            const hours = (Date.now() - r.e.createdAt.getTime()) / 3_600_000;
            const overdue = withManager && hours >= OVERDUE_HOURS;
            const facts = dayFacts.get(r.e.id);
            const co = r.e.type === "comp_off" ? compOff.get(r.e.employeeId) : undefined;
            return (
              <div key={r.e.id} className={`card rise relative overflow-hidden p-4 pl-5 transition hover:shadow-raised ${overdue ? "ring-1 ring-status-warning/40" : ""}`}>
                {overdue ? <span className="absolute inset-y-0 left-0 w-1 bg-status-warning" /> : null}
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex min-w-0 items-start gap-3.5 text-sm">
                    <Avatar name={r.name} size={42} />
                    <div className="min-w-0">
                      <div>
                        <Link className="link text-[14.5px] font-semibold text-foreground" href={`/employees/${r.e.employeeId}`}>
                          {r.name}
                        </Link>{" "}
                        <span className="text-muted-foreground">
                          {r.code} · {unitName.get(r.unitId)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <KindChip type={r.e.type} leaveCode={r.leave} />
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <CalendarDays aria-hidden className="size-3.5 text-muted-foreground" />
                          {r.e.toDate !== r.e.fromDate ? `${dateLabel(r.e.fromDate)} to ${dateLabel(r.e.toDate)}` : dateLabel(r.e.fromDate)}
                        </span>
                        {facts ? (
                          <span className="num rounded-md bg-muted px-2 py-0.5 text-xs text-foreground/80">
                            In {hhmm(facts.inAt)} · Out {facts.outAt ? hhmm(facts.outAt) : r.e.fromDate === ctx.today ? "still in" : "missing"}
                            {r.e.type === "regularise" && facts.outAt ? ` · worked ${duration(facts.workedMin)} of ${duration(facts.shift)}` : ""}
                          </span>
                        ) : null}
                        {co ? (
                          <span className="num rounded-md bg-status-progress-soft px-2 py-0.5 text-xs text-status-progress">Comp-off balance {co.balance}</span>
                        ) : null}
                      </div>
                      <div className="mt-1.5 flex items-start gap-1.5 text-muted-foreground">
                        <MessageSquareText aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                        <span>
                          “{r.e.note}” · asked {ago(r.e.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground">Waiting for</span>
                      {withManager ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pr-2.5 pl-0.5 font-semibold shadow-card">
                          <Avatar name={r.managerName!} size={22} />
                          {r.managerName}
                          <span className="font-normal text-muted-foreground">· manager</span>
                        </span>
                      ) : (
                        <Badge tone="primary">
                          <UserRoundCheck aria-hidden className="size-3.5" />
                          HR
                        </Badge>
                      )}
                    </div>
                    {overdue ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-status-warning">
                        <AlarmClock aria-hidden className="size-3.5" />
                        No answer for {ago(r.e.createdAt).replace(" ago", "")}
                      </span>
                    ) : null}
                    <DecideForms action={decideRequestAction} entryId={r.e.id} back={tab.key === "all" ? "/requests" : `/requests?type=${tab.key}`} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <h2 className="eyebrow mt-9 mb-3">Recently decided</h2>
      {done.length === 0 ? (
        <Empty>Nothing yet.</Empty>
      ) : (
        <div className="card rise overflow-x-auto p-2">
          <table className="table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Request</th>
                <th>Dates</th>
                <th>Result</th>
                <th>Decided by</th>
              </tr>
            </thead>
            <tbody>
              {done.map((r) => (
                <tr key={r.e.id}>
                  <td>
                    <Person name={r.name} code={r.code} size={28} />
                  </td>
                  <td>
                    <KindChip type={r.e.type} leaveCode={r.leave} />
                  </td>
                  <td className="whitespace-nowrap">{requestDates(r.e)}</td>
                  <td>
                    <RequestStatus status={r.e.status} />
                    {r.e.decisionNote && r.e.status !== "cancelled" ? <span className="text-xs text-muted-foreground"> · {r.e.decisionNote}</span> : null}
                  </td>
                  <td className="text-muted-foreground">
                    {r.e.status === "cancelled" ? "Employee" : r.deciderName ? `${r.deciderName} (manager)` : r.hrName ? `${r.hrName} (HR)` : "—"} · {when(r.e.decidedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {ENTRY_LABEL.regularise}: the day counts as present with full shift hours.
        {ctx.features["comp-off"] ? ` ${ENTRY_LABEL.comp_off_claim}: one comp-off day for working on a weekly off or holiday.` : ""}
      </p>
    </>
  );
}
