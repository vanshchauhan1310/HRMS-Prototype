// Comp-off balance (comp-off switch, categories with leave):
//   earned    = approved comp-off claims, one day each (a weekly off or holiday worked)
//   taken     = working days of approved Comp-Off entries
//   pending   = working days of Comp-Off requests still waiting
//   balance   = earned − taken;   available = balance − pending
// Claims still waiting don't count yet. There is no expiry (open question for Ardee).
import { and, eq, gte, inArray, isNull, or } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { categories, entries, holidays, units, type Employee } from "@/db/schema";
import type { Features } from "./features";
import { countLeaveDays } from "./leave";
import { weekday } from "./time";

export interface CompOffBalance {
  earned: number;
  taken: number;
  pending: number;
  balance: number;
  available: number;
  /** Claims waiting for approval */
  claimsWaiting: number;
}

export interface CompOffRow {
  type: "comp_off" | "comp_off_claim";
  status: "approved" | "pending";
  from: string;
  to: string;
  id: string;
}

/** Pure: the balance from an employee's comp-off rows. */
export function compOffBalance(rows: CompOffRow[], isOff: (d: string) => boolean, skipEntryId?: string): CompOffBalance {
  let earned = 0;
  let taken = 0;
  let pending = 0;
  let claimsWaiting = 0;
  for (const r of rows) {
    if (r.id === skipEntryId) continue;
    if (r.type === "comp_off_claim") {
      if (r.status === "approved") earned += 1;
      else claimsWaiting += 1;
      continue;
    }
    const days = countLeaveDays(r.from, r.to, isOff);
    if (r.status === "approved") taken += days;
    else pending += days;
  }
  const balance = earned - taken;
  return { earned, taken, pending, balance, available: balance - pending, claimsWaiting };
}

/** Comp-off is tracked for this employee: the switch is on and their category has leave. */
export function compOffTracked(features: Pick<Features, "comp-off">, category: { leave: boolean } | undefined): boolean {
  return features["comp-off"] && !!category?.leave;
}

/** Weekly offs and holidays of some employees' units, from `from` on. */
async function offDays(db: DbOrTx, tenantId: string, emps: Employee[], from: string) {
  const unitIds = [...new Set(emps.map((e) => e.unitId))];
  const [holRows, unitRows] = await Promise.all([
    db
      .select({ unitId: holidays.unitId, date: holidays.date })
      .from(holidays)
      .where(and(eq(holidays.tenantId, tenantId), gte(holidays.date, from), or(isNull(holidays.unitId), inArray(holidays.unitId, unitIds)))),
    db.select({ id: units.id, weeklyOff: units.weeklyOff }).from(units).where(and(eq(units.tenantId, tenantId), inArray(units.id, unitIds))),
  ]);
  const holidaySet = new Set(holRows.map((h) => `${h.unitId ?? "*"}|${h.date}`));
  const weeklyOff = new Map(unitRows.map((u) => [u.id, u.weeklyOff]));
  return (emp: Employee) => (d: string) => weekday(d) === weeklyOff.get(emp.unitId) || holidaySet.has(`*|${d}`) || holidaySet.has(`${emp.unitId}|${d}`);
}

/** Balances of employees whose comp-off is tracked; others are left out of the map. */
export async function loadCompOff(db: DbOrTx, tenantId: string, emps: Employee[], features: Pick<Features, "comp-off">, skipEntryId?: string): Promise<Map<string, CompOffBalance>> {
  const out = new Map<string, CompOffBalance>();
  if (!features["comp-off"] || emps.length === 0) return out;
  const cats = await db.select({ id: categories.id, leave: categories.leave }).from(categories).where(eq(categories.tenantId, tenantId));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const tracked = emps.filter((e) => compOffTracked(features, catById.get(e.categoryId)));
  if (tracked.length === 0) return out;
  const rows = await db
    .select({ id: entries.id, employeeId: entries.employeeId, type: entries.type, status: entries.status, from: entries.fromDate, to: entries.toDate })
    .from(entries)
    .where(
      and(
        eq(entries.tenantId, tenantId),
        inArray(
          entries.employeeId,
          tracked.map((e) => e.id),
        ),
        inArray(entries.type, ["comp_off", "comp_off_claim"]),
        inArray(entries.status, ["approved", "pending"]),
      ),
    );
  const earliest = rows.reduce((m, r) => (r.from < m ? r.from : m), "9999-12-31");
  const isOffFor = await offDays(db, tenantId, tracked, earliest);
  for (const e of tracked) {
    const mine = rows.filter((r) => r.employeeId === e.id) as (CompOffRow & { employeeId: string })[];
    out.set(e.id, compOffBalance(mine, isOffFor(e), skipEntryId));
  }
  return out;
}

/** Working days a comp-off from `from` to `to` uses for this employee. */
export async function compOffDays(db: DbOrTx, emp: Employee, from: string, to: string): Promise<number> {
  const isOff = (await offDays(db, emp.tenantId, [emp], from))(emp);
  return countLeaveDays(from, to, isOff);
}

