// Pieces shared by the HR Requests inbox, the manager's Team tab and the employee's Requests tab.
import { AlarmClockPlus, Briefcase, CalendarCheck2, CalendarPlus, Check, Clock4, Palmtree, X, type LucideIcon } from "lucide-react";
import type { EntryStatus, EntryType } from "@/db/schema";
import { ENTRY_LABEL } from "@/lib/rules";
import { LeaveCode } from "./leave-table";
import { TONE, type Tone } from "./ui";

export const KIND_META: Record<EntryType, { icon: LucideIcon; tone: Tone; hint: string; verb: string }> = {
  leave: { icon: Palmtree, tone: "info", hint: "PL, CL or SL from your balance", verb: "Ask for leave" },
  comp_off: { icon: CalendarCheck2, tone: "progress", hint: "Use a day off you earned", verb: "Apply comp-off" },
  comp_off_claim: { icon: CalendarPlus, tone: "progress", hint: "You worked on a weekly off or holiday", verb: "Claim a comp-off" },
  on_duty: { icon: Briefcase, tone: "orange", hint: "Working away from your unit", verb: "Ask for on-duty" },
  regularise: { icon: Clock4, tone: "warning", hint: "A short day or a missed punch-out", verb: "Regularise a day" },
  punch_fix: { icon: AlarmClockPlus, tone: "warning", hint: "Forgot to check in or out", verb: "Fix a missed punch" },
};

/** The kind of request: the leave code for leave (PL, CL …), else an icon and a name. */
export function KindChip({ type, leaveCode }: { type: EntryType; leaveCode?: string | null }) {
  if (type === "leave" && leaveCode) return <LeaveCode code={leaveCode} />;
  const m = KIND_META[type];
  const Icon = m.icon;
  return (
    <span className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-semibold whitespace-nowrap ring-1 ring-current/15 ring-inset ${TONE[m.tone].soft}`}>
      <Icon aria-hidden className="size-3.5" strokeWidth={2.2} />
      {ENTRY_LABEL[type]}
    </span>
  );
}

/** A square icon tile for a kind (phone lists). */
export function KindIcon({ type, size = 40 }: { type: EntryType; size?: number }) {
  const m = KIND_META[type];
  const Icon = m.icon;
  return (
    <span className={`grid shrink-0 place-items-center rounded-xl ${TONE[m.tone].soft}`} style={{ width: size, height: size }}>
      <Icon aria-hidden className="size-[45%]" strokeWidth={2.1} />
    </span>
  );
}

const STATUS: Record<EntryStatus, { label: string; tone: string; dot: string }> = {
  pending: { label: "Waiting", tone: "bg-status-warning-soft text-status-warning", dot: "bg-status-warning animate-pulse" },
  approved: { label: "Approved", tone: "bg-status-success-soft text-status-success", dot: "bg-status-success" },
  rejected: { label: "Rejected", tone: "bg-status-danger-soft text-status-danger", dot: "bg-status-danger" },
  cancelled: { label: "Cancelled", tone: "bg-status-neutral-soft text-status-neutral", dot: "bg-status-neutral" },
};

/** "Waiting for Rakesh", "Approved" … */
export function RequestStatus({ status, waitingFor }: { status: EntryStatus; waitingFor?: string }) {
  const s = STATUS[status];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${s.tone}`}>
      <span className={`size-1.5 rounded-full ${s.dot}`} />
      {status === "pending" && waitingFor ? `Waiting for ${waitingFor}` : s.label}
    </span>
  );
}

/**
 * Approve / reject. `layout="row"` for HR tables, `"stack"` for the phone (reject opens a reason box).
 * The Approve button is the first .btn-primary in the block (the smoke test relies on it).
 */
export function DecideForms({
  action,
  entryId,
  back,
  layout = "row",
}: {
  action: (fd: FormData) => Promise<void>;
  entryId: string;
  back?: string;
  layout?: "row" | "stack";
}) {
  if (layout === "stack") {
    return (
      <div className="mt-3.5 grid grid-cols-[1fr_auto] items-start gap-2">
        <form action={action}>
          <input type="hidden" name="entryId" value={entryId} />
          <input type="hidden" name="decision" value="approve" />
          {back ? <input type="hidden" name="back" value={back} /> : null}
          <button className="btn-primary h-11 w-full rounded-xl text-[14px]">
            <Check aria-hidden className="size-4" />
            Approve
          </button>
        </form>
        <details className="group">
          <summary className="btn h-11 cursor-pointer list-none rounded-xl px-4 text-[14px] text-status-danger [&::-webkit-details-marker]:hidden">
            <X aria-hidden className="size-4" />
            Reject
          </summary>
          <form action={action} className="rise absolute right-4 left-4 z-10 mt-2 space-y-2 rounded-2xl border border-border bg-card p-3 shadow-raised">
            <input type="hidden" name="entryId" value={entryId} />
            <input type="hidden" name="decision" value="reject" />
            {back ? <input type="hidden" name="back" value={back} /> : null}
            <input name="note" required minLength={3} maxLength={200} placeholder="Why reject? The employee sees this." className="input h-11" />
            <button className="btn-danger h-11 w-full rounded-xl">Reject request</button>
          </form>
        </details>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={action} className="flex items-center gap-1.5">
        <input type="hidden" name="entryId" value={entryId} />
        <input type="hidden" name="decision" value="reject" />
        {back ? <input type="hidden" name="back" value={back} /> : null}
        <input name="note" required minLength={3} placeholder="Why reject?" className="input w-44 text-xs" />
        <button className="btn-danger">
          <X aria-hidden className="size-4" />
          Reject
        </button>
      </form>
      <form action={action}>
        <input type="hidden" name="entryId" value={entryId} />
        <input type="hidden" name="decision" value="approve" />
        {back ? <input type="hidden" name="back" value={back} /> : null}
        <button className="btn-primary">
          <Check aria-hidden className="size-4" />
          Approve
        </button>
      </form>
    </div>
  );
}
