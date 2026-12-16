import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarPlus, ChevronDown, ChevronRight } from "lucide-react";
import { db } from "@/db";
import { LeaveCode, LeaveTable, leaveTone } from "@/components/leave-table";
import { PhoneHeader } from "@/components/phone";
import { Flash } from "@/components/ui";
import { loadCompOff } from "@/lib/compoff";
import { leaveChoice, leaveYearLabel, loadLeaveBook } from "@/lib/leave";
import { readParams, type SearchParams } from "@/lib/params";
import { requireEmployee } from "@/lib/session";

// Balances, plus the "Ask for leave" menu: leave types and comp-off in one place (REQ-027, REQ-029). The list of requests lives in the Requests tab.

const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace(/0$/, ""));

export default async function MyLeave({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireEmployee();
  const { employee: emp, today, tenant, can } = ctx;
  if (!can.leave) notFound();
  const q = await readParams(searchParams);
  const book = await loadLeaveBook(db, tenant.id, [emp], today);
  const rows = book.rows.get(emp.id) ?? [];
  // The leave types this employee can ask for, for the "Ask for leave" menu (REQ-027).
  // Same list as the form's Leave type select (rows are already the employee's category's types).
  const askable = leaveChoice(ctx.features, ctx.category, book.types).kind === "typed" ? rows : [];
  const compOff = can.compOff ? (await loadCompOff(db, tenant.id, [emp], ctx.features)).get(emp.id) : undefined;
  // Comp-off is a row of the same menu; there is no separate Apply comp-off button (REQ-029).
  const coRow = compOff && can.requests.comp_off ? compOff : undefined;
  const plainRow = can.requests.leave && !askable.length;
  const menuRow = "flex min-h-11 items-center gap-3 px-3.5 py-2.5 transition hover:bg-muted/50 active:bg-muted";

  return (
    <main className="px-4 pt-5 pb-4">
      <PhoneHeader title="My leave" sub={`Leave year ${leaveYearLabel(book.year, book.startMonth)}`} />
      <Flash ok={q("ok")} err={q("err")} />
      {rows.some((r) => r.tracked) ? (
        <div className="mb-3 grid grid-cols-3 gap-2.5">
          {rows
            .filter((r) => r.tracked)
            .slice(0, 3)
            .map((r) => {
              const total = r.opening + r.credited;
              const left = total > 0 ? Math.max(0, Math.min(1, r.balance / total)) : 0;
              return (
                <div key={r.type.id} className="card rise p-3">
                  <LeaveCode code={r.type.code} />
                  <div className="num mt-2 text-2xl leading-none font-semibold tracking-[-0.03em] whitespace-nowrap">{n(r.balance)}</div>
                  <div className="mt-1 text-[11px] text-muted-foreground">days left</div>
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
                    <div className={`h-full rounded-full ${leaveTone(r.type.code).bar}`} style={{ width: `${Math.round(left * 100)}%` }} />
                  </div>
                </div>
              );
            })}
        </div>
      ) : null}
      <div className="card rise p-1.5">{rows.length ? <LeaveTable rows={rows} compact /> : <p className="p-2 text-sm text-muted-foreground">No leave types for you.</p>}</div>
      <p className="mt-2 px-1 text-xs text-muted-foreground">Got = opening + credited so far. Weekly offs and holidays inside a leave are not counted.</p>

      {compOff ? (
        <div className="card rise mt-4 flex items-center gap-3 p-3.5">
          <LeaveCode code="CO" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[14px] font-semibold">Comp-off</div>
            <div className="text-xs text-muted-foreground">
              {compOff.earned} earned · {n(compOff.taken)} taken{compOff.pending ? ` · ${n(compOff.pending)} waiting` : ""}
              {compOff.claimsWaiting ? ` · ${compOff.claimsWaiting} claim${compOff.claimsWaiting === 1 ? "" : "s"} waiting` : ""}
            </div>
          </div>
          <div className="text-right">
            <div className="num text-2xl leading-none font-semibold whitespace-nowrap text-status-progress">{n(compOff.balance)}</div>
            <div className="text-[11px] text-muted-foreground">days left</div>
          </div>
        </div>
      ) : null}

      <div className="mt-5 grid gap-2.5">
        {(can.requests.leave && askable.length) || coRow ? (
          <details className="group">
            <summary className="btn-primary h-12 w-full cursor-pointer list-none rounded-xl text-[15px] [&::-webkit-details-marker]:hidden">
              <CalendarPlus aria-hidden className="size-4" />
              Ask for leave
              <ChevronDown aria-hidden className="size-4 transition group-open:rotate-180" />
            </summary>
            <ul className="card rise mt-2 divide-y divide-border">
              {plainRow ? (
                <li>
                  <Link href="/m/requests/new?type=leave" className={menuRow}>
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">Leave (no balance kept)</span>
                    <ChevronRight aria-hidden className="size-4 text-muted-foreground/60" />
                  </Link>
                </li>
              ) : null}
              {(can.requests.leave ? askable : []).map((r) => (
                <li key={r.type.id}>
                  <Link href={`/m/requests/new?type=leave&leaveType=${r.type.id}`} className={menuRow}>
                    <LeaveCode code={r.type.code} />
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{r.type.name}</span>
                    {r.tracked ? <span className="num text-xs whitespace-nowrap text-muted-foreground">{n(r.available)} available</span> : null}
                    <ChevronRight aria-hidden className="size-4 text-muted-foreground/60" />
                  </Link>
                </li>
              ))}
              {coRow ? (
                <li>
                  <Link href="/m/requests/new?type=comp_off" className={menuRow}>
                    <LeaveCode code="CO" />
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">Comp-off</span>
                    <span className="num text-xs whitespace-nowrap text-muted-foreground">{n(coRow.available)} available</span>
                    <ChevronRight aria-hidden className="size-4 text-muted-foreground/60" />
                  </Link>
                </li>
              ) : null}
            </ul>
          </details>
        ) : can.requests.leave ? (
          <Link href="/m/requests/new?type=leave" className="btn-primary h-12 w-full rounded-xl text-[15px]">
            <CalendarPlus aria-hidden className="size-4" />
            Ask for leave
          </Link>
        ) : null}
        {compOff ? (
          <Link href="/m/requests/new?type=comp_off_claim" className="btn h-11 w-full rounded-xl">
            Claim a comp-off
          </Link>
        ) : null}
        {can.anyRequest ? (
          <Link href="/m/requests" className="hit mt-1 text-center text-[13px] font-semibold text-primary hover:underline">
            See my requests
          </Link>
        ) : null}
      </div>
    </main>
  );
}
