import type { Unit } from "@/db/schema";
import { AutoInput, AutoSelect } from "./client";

/** A row of filters. Selects submit on change; "Apply" is there for typed text. */
export function FilterBar({ children }: { children: React.ReactNode }) {
  return (
    <form method="get" className="card rise mb-5 flex flex-wrap items-end gap-3 px-4 py-3.5">
      {children}
      <button className="btn">Apply</button>
    </form>
  );
}

export function UnitSelect({ units, value, allowAll }: { units: Unit[]; value: string; allowAll?: boolean }) {
  return (
    <label className="block min-w-52">
      <span className="label">Unit</span>
      <AutoSelect name="unit" defaultValue={value} className="input">
        {allowAll && units.length > 1 ? <option value="all">All units</option> : null}
        {units.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name} · {u.location}
          </option>
        ))}
      </AutoSelect>
    </label>
  );
}

export function DateInput({ name = "date", value, max, label = "Date" }: { name?: string; value: string; max?: string; label?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <AutoInput type="date" name={name} defaultValue={value} max={max} className="input" />
    </label>
  );
}

export function MonthInput({ value, max }: { value: string; max?: string }) {
  return (
    <label className="block">
      <span className="label">Month</span>
      <AutoInput type="month" name="month" defaultValue={value} max={max} className="input" />
    </label>
  );
}
