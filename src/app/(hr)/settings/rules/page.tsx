import { saveRulesAction } from "@/app/actions/config";
import { Card, Field, Flash, PageHeader } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default async function RulesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  const q = await readParams(searchParams);
  const s = ctx.settings;
  return (
    <>
      <PageHeader title="Rules" subtitle="Numbers your company decides. A change applies to every open month at once; locked months keep their numbers." />
      <Flash ok={q("ok")} err={q("err")} />
      <Card>
        <form action={saveRulesAction} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="OT starts after (minutes past the shift)">
              <input name="otMinMinutes" type="number" min={0} max={240} defaultValue={s.otMinMinutes} required className="input" />
            </Field>
            <Field label="OT is counted in steps of (minutes)">
              <input name="otStepMinutes" type="number" min={1} max={120} defaultValue={s.otStepMinutes} required className="input" />
            </Field>
            <Field label="Leave year starts in">
              <select name="leaveYearStartMonth" defaultValue={String(s.leaveYearStartMonth)} className="input">
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                    {i === 0 ? " (calendar year)" : i === 3 ? " (financial year)" : ""}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-3">
            <Field
              label="Grace for late and early (minutes)"
              hint="Coming in up to this many minutes after the shift starts, or leaving this many minutes before it ends, isn't marked. Past that, the minutes count from the shift start or end."
            >
              <input name="graceMin" type="number" min={0} max={120} defaultValue={s.graceMin} required className="input" />
            </Field>
          </div>
          {ctx.features["employee-app.regularise"] ? (
            <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-3">
              <Field label="Regularisations allowed per week" hint="Monday to Sunday. Each one counts the day as present with full shift hours.">
                <select name="regularisePerWeek" defaultValue={String(s.regularisePerWeek)} className="input">
                  {[1, 2, 3, 4, 5, 6, 7].map((k) => (
                    <option key={k} value={k}>
                      {k} {k === 1 ? "day" : "days"} a week
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : (
            <input type="hidden" name="regularisePerWeek" value={s.regularisePerWeek} />
          )}
          {ctx.features["employee-app.punch-fix"] ? (
            <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-3">
              <Field label="Missed-punch fixes a week" hint="Monday to Sunday. Each approved fix adds the forgotten punch at the time the employee gives.">
                <select name="punchFixPerWeek" defaultValue={String(s.punchFixPerWeek)} className="input">
                  {[1, 2, 3, 4, 5, 6, 7].map((k) => (
                    <option key={k} value={k}>
                      {k} {k === 1 ? "fix" : "fixes"} a week
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : (
            <input type="hidden" name="punchFixPerWeek" value={s.punchFixPerWeek} />
          )}
          <p className="text-xs text-muted-foreground">
            Example with {s.otMinMinutes} and {s.otStepMinutes}: 25 extra minutes give {s.otMinMinutes > 25 ? "no" : `${Math.floor(25 / s.otStepMinutes) * s.otStepMinutes} min`} OT; 75 extra minutes give{" "}
            {75 < s.otMinMinutes ? "no OT" : `${Math.floor(75 / s.otStepMinutes) * s.otStepMinutes} min`}.
          </p>
          <button className="btn-primary">Save rules</button>
        </form>
      </Card>
    </>
  );
}
