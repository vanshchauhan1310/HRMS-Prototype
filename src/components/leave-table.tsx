import type { Breakdown } from "@/lib/leave";

const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace(/0$/, ""));

/** A steady colour per leave code, so PL / CL / SL look the same on every screen. */
export function leaveTone(code: string): { chip: string; bar: string } {
  switch (code.toUpperCase()) {
    case "PL":
    case "EL":
      return { chip: "bg-primary-soft text-primary ring-primary/20", bar: "bg-primary" };
    case "CL":
      return { chip: "bg-teal-soft text-teal ring-teal/20", bar: "bg-teal" };
    case "SL":
      return { chip: "bg-status-info-soft text-status-info ring-status-info/20", bar: "bg-status-info" };
    case "CO":
      return { chip: "bg-status-progress-soft text-status-progress ring-status-progress/20", bar: "bg-status-progress" };
    default:
      return { chip: "bg-muted text-foreground/80 ring-border", bar: "bg-status-neutral" };
  }
}

export function LeaveCode({ code }: { code: string }) {
  return <span className={`inline-grid h-7 min-w-9 place-items-center rounded-md px-1.5 text-[12px] font-bold tracking-wide ring-1 ring-inset ${leaveTone(code).chip}`}>{code}</span>;
}

/** One row per leave type: opening, credited, taken, pending, balance. Used by HR and on the phone. */
export function LeaveTable({ rows, compact = false }: { rows: Breakdown[]; compact?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            <th>Leave</th>
            {compact ? null : <th className="text-right">Opening</th>}
            <th className="text-right">{compact ? "Got" : "Credited"}</th>
            <th className="text-right">Taken</th>
            <th className="text-right">Pending</th>
            <th className="text-right">Balance</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const total = r.opening + r.credited;
            const left = r.tracked && total > 0 ? Math.max(0, Math.min(1, r.balance / total)) : 0;
            return (
              <tr key={r.type.id}>
                <td>
                  <div className="flex items-center gap-2.5">
                    <LeaveCode code={r.type.code} />
                    {compact ? null : (
                      <div className="min-w-0">
                        <div className="font-medium">{r.type.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {r.tracked ? `${n(r.type.daysPerYear)} days a year, ${r.type.accrual === "monthly" ? "credited monthly" : "credited at the start of the year"}` : "No balance kept"}
                          {r.type.paid ? "" : " · unpaid"}
                        </div>
                      </div>
                    )}
                  </div>
                </td>
                {compact ? null : <td className="num text-right text-muted-foreground">{r.tracked ? n(r.opening) : "—"}</td>}
                <td className="num text-right">{r.tracked ? n(compact ? r.opening + r.credited : r.credited) : "—"}</td>
                <td className="num text-right">{n(r.taken)}</td>
                <td className="num text-right">{r.pending ? <span className="font-semibold text-status-warning">{n(r.pending)}</span> : "0"}</td>
                <td className="text-right">
                  <span className={`num text-[15px] font-semibold ${r.tracked && r.balance <= 0 ? "text-status-danger" : "text-foreground"}`}>{r.tracked ? n(r.balance) : "—"}</span>
                  {r.tracked && !compact ? (
                    <span className="mt-1 ml-auto block h-1 w-14 overflow-hidden rounded-full bg-muted">
                      <span className={`block h-full rounded-full ${leaveTone(r.type.code).bar}`} style={{ width: `${Math.round(left * 100)}%` }} />
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
