import { saveEmployeeAction } from "@/app/actions/hr";
import type { Category, Employee, Shift, Unit } from "@/db/schema";
import { minutesToHhmm } from "@/lib/time";
import { Field } from "./ui";

function categoryHint(c: Category): string {
  const parts = [c.payslips ? "payslips" : "", c.earnsOt ? "OT hours" : "", c.leave ? "leave" : ""].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

export interface ManagerChoice {
  id: string;
  name: string;
  code: string;
  designation: string;
  unitName: string;
}

export function EmployeeForm({
  employee,
  units,
  shifts,
  categories,
  phoneCheckin,
  managers,
}: {
  employee?: Employee;
  units: Unit[];
  shifts: Shift[];
  categories: Category[];
  phoneCheckin: boolean;
  /** Everyone who can be a reporting manager (managers switch on); undefined hides the field */
  managers?: ManagerChoice[];
}) {
  const e = employee;
  const byUnit = new Map<string, ManagerChoice[]>();
  for (const m of managers ?? []) {
    if (m.id === e?.id) continue;
    const list = byUnit.get(m.unitName);
    if (list) list.push(m);
    else byUnit.set(m.unitName, [m]);
  }
  return (
    <form action={saveEmployeeAction} className="grid gap-4 sm:grid-cols-2">
      {e ? <input type="hidden" name="id" value={e.id} /> : null}
      <Field label="Employee ID">
        <input name="code" defaultValue={e?.code} required maxLength={20} className="input font-mono" />
      </Field>
      <Field label="Name">
        <input name="name" defaultValue={e?.name} required maxLength={100} className="input" />
      </Field>
      <Field label="Department">
        <input name="department" defaultValue={e?.department} maxLength={60} className="input" />
      </Field>
      <Field label="Designation">
        <input name="designation" defaultValue={e?.designation} maxLength={60} className="input" />
      </Field>
      <Field label="Unit">
        <select name="unitId" defaultValue={e?.unitId ?? units[0]?.id} className="input">
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} · {u.location}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Shift">
        <select name="shiftId" defaultValue={e?.shiftId ?? ""} className="input">
          <option value="">Unit&apos;s default shift</option>
          {shifts.map((s) => (
            <option key={s.id} value={s.id}>
              {units.find((u) => u.id === s.unitId)?.name} · {s.name} {minutesToHhmm(s.startMin)}–{minutesToHhmm(s.endMin)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Category">
        <select name="categoryId" defaultValue={e?.categoryId ?? categories[0]?.id} className="input">
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {categoryHint(c)}
            </option>
          ))}
        </select>
      </Field>
      {managers ? (
        <Field label="Reporting manager" hint="Their phone requests go to this person first; HR can still decide.">
          <select name="managerId" defaultValue={e?.managerId ?? ""} className="input">
            <option value="">No reporting manager (requests go to HR)</option>
            {[...byUnit].map(([unit, list]) => (
              <optgroup key={unit} label={unit}>
                {list.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.code}
                    {m.designation ? ` · ${m.designation}` : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label="Mobile">
        <input name="mobile" defaultValue={e?.mobile} inputMode="tel" placeholder="10 digits" className="input" />
      </Field>
      <Field label="Joining date">
        <input type="date" name="joiningDate" defaultValue={e?.joiningDate ?? ""} className="input" />
      </Field>
      <div className="flex flex-col justify-end gap-2 text-sm">
        {phoneCheckin ? (
          <label className="flex items-center gap-2">
            <input type="checkbox" name="phoneCheckin" defaultChecked={e?.phoneCheckin ?? false} />
            Checks in from the phone (remote site)
          </label>
        ) : e?.phoneCheckin ? (
          <input type="hidden" name="phoneCheckin" value="on" />
        ) : null}
        <label className="flex items-center gap-2">
          <input type="checkbox" name="active" defaultChecked={e?.active ?? true} />
          Active (untick when the employee leaves)
        </label>
      </div>
      <div className="sm:col-span-2">
        <button className="btn-primary">{e ? "Save" : "Add employee"}</button>
      </div>
    </form>
  );
}
