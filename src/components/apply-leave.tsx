// The HR web "Apply leave" form (REQ-011), on the employee page and in the Requests inbox.
// Typed leave shows a leave type select with what is available; plain leave shows "Leave (no balance kept)".
import { CalendarPlus } from "lucide-react";
import type { Breakdown } from "@/lib/leave";
import { REQUEST_DAYS_BACK } from "@/lib/requests";
import { addDays } from "@/lib/time";
import { Field } from "./ui";

const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace(/0$/, ""));

export function LeaveFields({
  action,
  back,
  employeeId,
  rows,
  today,
  submitLabel = "Apply leave",
}: {
  action: (fd: FormData) => Promise<void>;
  back?: string;
  /** Hidden field: the employee the leave is for */
  employeeId: string;
  /** One row per leave type when the choice is typed; empty for plain leave */
  rows: Breakdown[];
  today: string;
  submitLabel?: string;
}) {
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-[minmax(11rem,1.2fr)_9.5rem_9.5rem_minmax(12rem,2fr)_auto] sm:items-end">
      <input type="hidden" name="employeeId" value={employeeId} />
      {back ? <input type="hidden" name="back" value={back} /> : null}
      {rows.length ? (
        <Field label="Leave type">
          <select name="leaveTypeId" required className="input">
            {rows.map((r) => (
              <option key={r.type.id} value={r.type.id}>
                {r.type.code} · {r.type.name}
                {r.tracked ? ` (${n(r.available)} available)` : ""}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <div>
          <span className="label">Leave type</span>
          <div className="flex h-9 items-center rounded-lg bg-muted/60 px-3 text-sm text-foreground/80">Leave (no balance kept)</div>
        </div>
      )}
      <Field label="From">
        <input type="date" name="from" required min={addDays(today, -REQUEST_DAYS_BACK)} defaultValue={today} className="input" />
      </Field>
      <Field label="To">
        <input type="date" name="to" min={addDays(today, -REQUEST_DAYS_BACK)} defaultValue={today} className="input" />
      </Field>
      <Field label="Reason">
        <input name="note" required minLength={3} maxLength={200} placeholder="e.g. Family function" className="input" />
      </Field>
      <button className="btn-primary">
        <CalendarPlus aria-hidden className="size-4" />
        {submitLabel}
      </button>
    </form>
  );
}
