import { notFound } from "next/navigation";
import { Send, ShieldCheck } from "lucide-react";
import { submitRequestAction } from "@/app/actions/phone";
import { db } from "@/db";
import { PhoneHeader } from "@/components/phone";
import { KIND_META, KindIcon } from "@/components/requests";
import { Avatar, Field, Flash } from "@/components/ui";
import { loadCompOff } from "@/lib/compoff";
import { loadLeaveBook } from "@/lib/leave";
import { readParams, type SearchParams } from "@/lib/params";
import { activeManagerOf } from "@/lib/people";
import { eligibleDays, REQUEST_DAYS_BACK, REQUEST_KINDS, type RequestKind } from "@/lib/requests";
import { ENTRY_LABEL } from "@/lib/rules";
import { requireEmployee } from "@/lib/session";
import { addDays, dateLabel, dayName, duration, hhmm, weekOf } from "@/lib/time";

const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace(/0$/, ""));

const PLACEHOLDER: Record<RequestKind, string> = {
  leave: "e.g. Family function",
  comp_off: "e.g. Personal work at home",
  comp_off_claim: "e.g. Worked on Sunday for the dispatch",
  on_duty: "e.g. Customer visit at JSW Dolvi",
  regularise: "e.g. Had to leave early: family emergency",
};

export default async function NewRequest({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireEmployee();
  const { employee: emp, today, tenant, can, settings } = ctx;
  const q = await readParams(searchParams);
  const kind = q("type") as RequestKind;
  if (!REQUEST_KINDS.includes(kind) || !can.requests[kind]) notFound();
  const manager = await activeManagerOf(db, emp, can.managers);
  const to = manager ? manager.name.split(" ")[0] : "HR";
  const meta = KIND_META[kind];

  const book = kind === "leave" ? await loadLeaveBook(db, tenant.id, [emp], today) : null;
  const leaveRows = book?.rows.get(emp.id) ?? [];
  const compOff = kind === "comp_off" ? (await loadCompOff(db, tenant.id, [emp], ctx.features)).get(emp.id) : undefined;
  const days = kind === "regularise" || kind === "comp_off_claim" ? await eligibleDays(db, emp, kind, today, settings.regularisePerWeek) : [];
  const picked = q("d") && days.some((d) => d.date === q("d") && !d.blocked) ? q("d") : days.find((d) => !d.blocked)?.date;
  const week = weekOf(today);
  const minDate = addDays(today, -REQUEST_DAYS_BACK);
  const dateFields = (
    <div className="grid grid-cols-2 gap-3">
      <Field label="From">
        <input type="date" name="from" required min={minDate} defaultValue={kind === "on_duty" ? today : addDays(today, 1)} className="input h-11" />
      </Field>
      <Field label="To">
        <input type="date" name="to" min={minDate} defaultValue={kind === "on_duty" ? today : addDays(today, 1)} className="input h-11" />
      </Field>
    </div>
  );
  const noDays = (kind === "regularise" || kind === "comp_off_claim") && !days.some((d) => !d.blocked);

  return (
    <main className="px-4 pt-5 pb-4">
      <PhoneHeader title={meta.verb} back="/m/requests" sub={meta.hint} />
      <Flash ok={q("ok")} err={q("err")} />

      {kind === "regularise" ? (
        <div className="card rise mb-4 flex items-start gap-3 bg-status-warning-soft/50 p-3.5 text-[13px]">
          <KindIcon type="regularise" size={34} />
          <p className="text-foreground/85">
            Left early, or forgot to punch out? Once approved, the day counts as <b>present with your full shift hours</b>. You can regularise{" "}
            <b>
              {settings.regularisePerWeek} day{settings.regularisePerWeek === 1 ? "" : "s"} a week
            </b>{" "}
            (Monday–Sunday; this week: {dateLabel(week.from)} – {dateLabel(week.to)}).
          </p>
        </div>
      ) : null}
      {kind === "comp_off" && compOff ? (
        <div className="card rise mb-4 grid grid-cols-3 divide-x divide-border py-3 text-center">
          <div>
            <div className="num text-xl font-semibold text-status-progress">{n(compOff.available)}</div>
            <div className="text-[11px] text-muted-foreground">available</div>
          </div>
          <div>
            <div className="num text-xl font-semibold">{compOff.earned}</div>
            <div className="text-[11px] text-muted-foreground">earned</div>
          </div>
          <div>
            <div className="num text-xl font-semibold">{n(compOff.taken)}</div>
            <div className="text-[11px] text-muted-foreground">taken</div>
          </div>
        </div>
      ) : null}

      {noDays ? (
        <div className="card rise p-5 text-center text-sm text-muted-foreground">
          <div className="mx-auto mb-2 w-fit">
            <KindIcon type={kind} size={44} />
          </div>
          {kind === "regularise"
            ? days.length
              ? "This week's regularisations are used up. Talk to HR if you need more."
              : `No day to regularise in the last ${REQUEST_DAYS_BACK} days: every working day has its punch-out and full hours.`
            : `No weekly off or holiday worked in the last ${REQUEST_DAYS_BACK} days.`}
        </div>
      ) : (
        <form action={submitRequestAction} className="card rise space-y-4 p-4">
          <input type="hidden" name="kind" value={kind} />
          {kind === "leave" ? (
            <>
              <Field label="Leave type">
                <select name="leaveTypeId" className="input h-11">
                  {leaveRows.map((r) => (
                    <option key={r.type.id} value={r.type.id}>
                      {r.type.code} · {r.type.name}
                      {r.tracked ? ` (${n(r.available)} available)` : ""}
                    </option>
                  ))}
                </select>
              </Field>
              {dateFields}
            </>
          ) : kind === "comp_off" || kind === "on_duty" ? (
            dateFields
          ) : (
            <fieldset>
              <legend className="label">{kind === "regularise" ? "Which day?" : "Which off day did you work?"}</legend>
              <div className="space-y-2">
                {days.slice(0, 12).map((d) => (
                  <label
                    key={d.date}
                    className={`flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 transition has-[:checked]:border-primary has-[:checked]:bg-primary-soft/50 has-[:checked]:ring-1 has-[:checked]:ring-primary/30 ${
                      d.blocked ? "opacity-50" : "cursor-pointer"
                    }`}
                  >
                    <input type="radio" name="from" value={d.date} defaultChecked={d.date === picked} disabled={!!d.blocked} required className="size-4 accent-primary" />
                    <span className="grid w-11 shrink-0 text-center leading-tight">
                      <span className="num text-lg font-semibold">{d.date.slice(8)}</span>
                      <span className="text-[10.5px] font-medium text-muted-foreground uppercase">{dayName(d.date)}</span>
                    </span>
                    <span className="min-w-0 flex-1 text-[12.5px] leading-snug">
                      <span className="num block font-medium">
                        In {hhmm(d.inAt)} · Out{" "}
                        {d.outAt ? hhmm(d.outAt) : d.date === today ? <span className="text-status-progress">still in</span> : <span className="text-status-danger">missing</span>}
                      </span>
                      <span className="block text-muted-foreground">
                        {d.blocked
                          ? d.blocked
                          : kind === "regularise"
                            ? d.outAt
                              ? `Worked ${duration(d.workedMin)} of ${duration(d.shiftMinutes)}`
                              : d.date === today
                                ? "Today: leaving before the end of the shift"
                                : "No punch-out"
                            : `Worked ${duration(d.workedMin)}`}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <Field label="Reason">
            <input name="note" required minLength={3} maxLength={200} placeholder={PLACEHOLDER[kind]} className="input h-11" />
          </Field>
          <button className="btn-primary h-12 w-full rounded-xl text-[15px]">
            <Send aria-hidden className="size-4" />
            Send to {to}
          </button>
          <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            {manager ? <Avatar name={manager.name} size={18} /> : <ShieldCheck aria-hidden className="size-3.5" />}
            {manager ? `${manager.name} approves ${ENTRY_LABEL[kind].toLowerCase()} for you. HR can also decide.` : "HR approves this."}
          </p>
        </form>
      )}
    </main>
  );
}
