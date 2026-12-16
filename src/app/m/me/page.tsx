import Link from "next/link";
import { ChevronRight, LogOut, Network, Phone, UsersRound } from "lucide-react";
import { logoutEmployee } from "@/app/actions/auth";
import { db } from "@/db";
import { Avatar } from "@/components/ui";
import { directReports, reportingChain } from "@/lib/people";
import { requireEmployee } from "@/lib/session";
import { dateLabel } from "@/lib/time";

// Profile, reporting line and sign-out. Documents and holidays are on Home only (one place each).
export default async function Me() {
  const { employee: emp, unit, category, tenant, can } = await requireEmployee();
  const [chain, team] = can.managers ? await Promise.all([reportingChain(db, emp), directReports(db, tenant.id, emp.id)]) : [[], []];
  const manager = chain[0];
  const rows: [string, string][] = [
    ["Employee ID", emp.code],
    ["Department", emp.department || "—"],
    ["Designation", emp.designation || "—"],
    ["Unit", `${unit.name}${unit.location ? `, ${unit.location}` : ""}`],
    ["Category", category.name],
    ["Mobile", emp.mobile || "—"],
    ["Joined", emp.joiningDate ? dateLabel(emp.joiningDate) : "—"],
    ["Company", tenant.name],
  ];
  return (
    <main className="px-4 pt-5 pb-4">
      <section className="card rise overflow-hidden">
        <div className="brand-surface relative h-20 overflow-hidden">
          <div className="brand-grid absolute inset-0" />
        </div>
        <div className="relative -mt-9 flex flex-col items-center px-4 pb-5 text-center">
          <span className="rounded-full bg-card p-1 shadow-raised">
            <Avatar name={emp.name} size={72} />
          </span>
          <h1 className="mt-2.5 text-xl font-semibold tracking-[-0.02em]">{emp.name}</h1>
          <div className="text-[13px] text-muted-foreground">
            {emp.designation || category.name} · {tenant.name}
          </div>
        </div>
        <dl className="divide-y divide-border border-t border-border text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 px-4 py-3">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 text-right font-medium break-words">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      <p className="mt-2 px-1 text-xs text-muted-foreground">Something wrong? Tell HR; they keep your details.</p>

      {can.managers ? (
        <>
          <h2 className="eyebrow mt-7 mb-2.5 px-1">Reports to</h2>
          {manager ? (
            <div className="card rise flex items-center gap-3 p-3.5">
              <Avatar name={manager.name} size={46} />
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-[15px] font-semibold">{manager.name}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {manager.designation || manager.code} · {manager.code}
                </div>
                <div className="mt-1 text-[11.5px] text-primary">Approves your requests</div>
              </div>
              {manager.mobile ? (
                <a href={`tel:${manager.mobile}`} aria-label={`Call ${manager.name}`} className="hit grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft text-primary transition hover:bg-primary/15 active:scale-95">
                  <Phone aria-hidden className="size-4" />
                </a>
              ) : null}
            </div>
          ) : (
            <p className="card rise p-4 text-sm text-muted-foreground">No reporting manager is set. Your requests go to HR.</p>
          )}

          {chain.length > 1 || team.length ? (
            <section className="card rise mt-3 p-4">
              <h3 className="mb-3 flex items-center gap-2 text-[13.5px] font-semibold">
                <Network aria-hidden className="size-4 text-primary" />
                Your reporting line
              </h3>
              <ol className="relative ml-[15px] space-y-3 border-l-2 border-dashed border-border pl-5">
                {[...chain].reverse().map((m) => (
                  <li key={m.id} className="relative">
                    <span className="absolute top-1/2 -left-[37px] -translate-y-1/2 rounded-full bg-card p-0.5">
                      <Avatar name={m.name} size={28} />
                    </span>
                    <div className="text-[13px] leading-tight font-medium">{m.name}</div>
                    <div className="text-xs text-muted-foreground">{m.designation || m.code}</div>
                  </li>
                ))}
                <li className="relative">
                  <span className="absolute top-1/2 -left-[37px] -translate-y-1/2 rounded-full bg-card p-0.5 ring-2 ring-primary">
                    <Avatar name={emp.name} size={28} />
                  </span>
                  <div className="text-[13px] leading-tight font-semibold text-primary">You</div>
                  <div className="text-xs text-muted-foreground">{emp.designation || emp.code}</div>
                </li>
                {team.length ? (
                  <li className="relative">
                    <span className="absolute top-1/2 -left-[35px] grid size-7 -translate-y-1/2 place-items-center rounded-full bg-teal-soft text-teal ring-2 ring-card">
                      <UsersRound aria-hidden className="size-3.5" />
                    </span>
                    <Link href="/m/team" className="hit flex items-center justify-between gap-2 rounded-lg transition hover:text-primary">
                      <span>
                        <span className="block text-[13px] leading-tight font-medium">
                          Your team · {team.length} {team.length === 1 ? "person" : "people"}
                        </span>
                        <span className="flex -space-x-1.5 pt-1">
                          {team.slice(0, 6).map((t) => (
                            <span key={t.id} className="rounded-full ring-2 ring-card">
                              <Avatar name={t.name} size={22} />
                            </span>
                          ))}
                        </span>
                      </span>
                      <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
                    </Link>
                  </li>
                ) : null}
              </ol>
            </section>
          ) : null}
        </>
      ) : null}

      <form action={logoutEmployee} className="mt-6">
        <button className="btn h-12 w-full rounded-xl text-[15px] text-status-danger">
          <LogOut aria-hidden className="size-4" />
          Sign out
        </button>
      </form>
    </main>
  );
}
