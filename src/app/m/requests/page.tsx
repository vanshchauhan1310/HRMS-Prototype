import { alias } from "drizzle-orm/pg-core";
import { and, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { cancelRequestAction } from "@/app/actions/phone";
import { db } from "@/db";
import { employees, entries, leaveTypes, users, type EntryType } from "@/db/schema";
import { PhoneHeader } from "@/components/phone";
import { KIND_META, KindIcon, RequestStatus } from "@/components/requests";
import { Avatar, Flash } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { activeManagerOf } from "@/lib/people";
import { REQUEST_KINDS, requestDates } from "@/lib/requests";
import { ENTRY_LABEL } from "@/lib/rules";
import { requireEmployee } from "@/lib/session";
import { ago, hhmm } from "@/lib/time";

export default async function MyRequests({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireEmployee();
  const { employee: emp, can } = ctx;
  if (!can.anyRequest) notFound();
  const q = await readParams(searchParams);
  const manager = await activeManagerOf(db, emp, can.managers);
  const decider = alias(employees, "decider");
  const mine = await db
    .select({ e: entries, code: leaveTypes.code, hr: users.name, mgr: decider.name })
    .from(entries)
    .leftJoin(leaveTypes, eq(leaveTypes.id, entries.leaveTypeId))
    .leftJoin(users, eq(users.id, entries.decidedBy))
    .leftJoin(decider, eq(decider.id, entries.decidedByEmployeeId))
    .where(and(eq(entries.tenantId, emp.tenantId), eq(entries.employeeId, emp.id), eq(entries.source, "employee")))
    .orderBy(desc(entries.createdAt))
    .limit(30);
  const kinds = REQUEST_KINDS.filter((k) => can.requests[k]);
  const waitingFor = manager ? manager.name.split(" ")[0] : "HR";

  return (
    <main className="px-4 pt-5 pb-4">
      <PhoneHeader title="Requests" sub="Leave, comp-off, on-duty, regularisation and missed punches, in one place." />
      <Flash ok={q("ok")} err={q("err")} />

      <div className="card rise mb-5 flex items-center gap-3 p-3.5">
        {manager ? (
          <Avatar name={manager.name} size={40} />
        ) : (
          <span className="grid size-10 place-items-center rounded-full bg-primary-soft text-primary">
            <ShieldCheck aria-hidden className="size-5" />
          </span>
        )}
        <div className="min-w-0 leading-tight">
          <div className="text-xs text-muted-foreground">Your requests go to</div>
          <div className="truncate text-[14.5px] font-semibold">{manager ? `${manager.name} · your manager` : "HR"}</div>
          {manager ? <div className="text-xs text-muted-foreground">If they are away, HR can decide.</div> : null}
        </div>
      </div>

      <h2 className="eyebrow mb-2.5 px-1">New request</h2>
      <nav className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {kinds.map((k, i) => (
          <Link
            key={k}
            href={`/m/requests/new?type=${k}`}
            className={`card rise flex min-w-0 items-center gap-3 p-3.5 transition hover:border-border-strong hover:bg-muted/30 active:scale-[0.98] ${kinds.length % 2 === 1 && i === kinds.length - 1 ? "col-span-2 lg:col-span-1" : ""}`}
          >
            <KindIcon type={k} size={38} />
            <span className="min-w-0 leading-tight">
              <span className="block text-[13.5px] font-semibold">{KIND_META[k].verb}</span>
              <span className="mt-0.5 block text-[11.5px] text-muted-foreground">{k === "leave" && !can.leave ? "Days off; no balance kept" : KIND_META[k].hint}</span>
            </span>
          </Link>
        ))}
      </nav>

      <h2 className="eyebrow mt-7 mb-2.5 px-1">My requests</h2>
      {mine.length === 0 ? (
        <p className="card p-4 text-sm text-muted-foreground">None yet.</p>
      ) : (
        <ul className="card rise divide-y divide-border text-sm">
          {mine.map(({ e, code, hr, mgr }) => (
            <li key={e.id} className="px-4 py-3.5">
              <div className="flex items-start gap-3">
                <KindIcon type={e.type as EntryType} size={36} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 leading-tight">
                      <div className="truncate font-semibold">
                        {ENTRY_LABEL[e.type]}
                        {code ? ` · ${code}` : ""}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {requestDates(e)}
                        {e.punchAt ? ` · at ${hhmm(e.punchAt)}` : ""}
                      </div>
                    </div>
                    <RequestStatus status={e.status} waitingFor={waitingFor} />
                  </div>
                  {e.note ? <div className="mt-1.5 text-xs break-words text-muted-foreground">“{e.note}” · {ago(e.createdAt)}</div> : null}
                  {e.status === "approved" || e.status === "rejected" ? (
                    <div className={`mt-1 text-xs break-words ${e.status === "rejected" ? "text-status-danger" : "text-status-success"}`}>
                      {e.status === "approved" ? "Approved" : "Rejected"} by {mgr ?? (hr ? `HR (${hr})` : "HR")}
                      {e.decisionNote && e.status === "rejected" ? `: ${e.decisionNote}` : ""}
                    </div>
                  ) : null}
                  {e.status === "pending" ? (
                    <form action={cancelRequestAction} className="mt-1.5">
                      <input type="hidden" name="entryId" value={e.id} />
                      <button className="link hit text-xs">Cancel this request</button>
                    </form>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {can.leave ? (
        <Link href="/m/leave" className="hit mt-4 flex items-center justify-between rounded-xl px-1 text-[13px] font-semibold text-primary hover:underline">
          See your leave balance
          <ChevronRight aria-hidden className="size-4" />
        </Link>
      ) : null}
    </main>
  );
}
