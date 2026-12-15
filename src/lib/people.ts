// The people hierarchy (managers switch): every employee may have one reporting manager, another employee of
// the same tenant. Nobody can report to themselves, directly or round a loop.
import { and, asc, eq, inArray } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { employees, units, type Employee } from "@/db/schema";
import { UserError } from "./scope";

/** Pure: would giving `employeeId` the manager `managerId` make a loop? */
export function wouldCycle(managerOf: ReadonlyMap<string, string | null>, employeeId: string, managerId: string | null): boolean {
  const seen = new Set<string>();
  let cur = managerId;
  while (cur) {
    if (cur === employeeId) return true;
    if (seen.has(cur)) return false; // a loop elsewhere, not through this employee
    seen.add(cur);
    cur = managerOf.get(cur) ?? null;
  }
  return false;
}

export interface OrgNode<T> {
  person: T;
  reports: OrgNode<T>[];
  /** Everyone below, at every level */
  size: number;
}

/**
 * Pure: the org tree. Roots are people with no manager, or whose manager is not in the list.
 * A loop (bad data) can't hang it: each person is placed once.
 */
export function buildOrgTree<T extends { id: string; managerId: string | null }>(people: T[], sort: (a: T, b: T) => number = () => 0): OrgNode<T>[] {
  const ids = new Set(people.map((p) => p.id));
  const kids = new Map<string, T[]>();
  const roots: T[] = [];
  for (const p of people) {
    if (p.managerId && ids.has(p.managerId) && p.managerId !== p.id) {
      const list = kids.get(p.managerId);
      if (list) list.push(p);
      else kids.set(p.managerId, [p]);
    } else roots.push(p);
  }
  const placed = new Set<string>();
  const build = (p: T): OrgNode<T> => {
    placed.add(p.id);
    const reports = (kids.get(p.id) ?? []).filter((k) => !placed.has(k.id)).sort(sort).map(build);
    return { person: p, reports, size: reports.reduce((n, r) => n + 1 + r.size, 0) };
  };
  const tree = roots.sort(sort).map(build);
  // People caught in a loop have no root: show them at the top.
  for (const p of people) if (!placed.has(p.id)) tree.push(build(p));
  return tree;
}

/** The manager, the manager's manager … (at most 10 levels, loop-safe). Active managers only. */
export async function reportingChain(db: DbOrTx, emp: Employee): Promise<Employee[]> {
  const chain: Employee[] = [];
  const seen = new Set([emp.id]);
  let next = emp.managerId;
  while (next && !seen.has(next) && chain.length < 10) {
    seen.add(next);
    const [m] = await db.select().from(employees).where(and(eq(employees.tenantId, emp.tenantId), eq(employees.id, next)));
    if (!m || !m.active) break;
    chain.push(m);
    next = m.managerId;
  }
  return chain;
}

/** Active employees who report to this one directly. */
export async function directReports(db: DbOrTx, tenantId: string, managerId: string): Promise<Employee[]> {
  return db
    .select()
    .from(employees)
    .where(and(eq(employees.tenantId, tenantId), eq(employees.managerId, managerId), eq(employees.active, true)))
    .orderBy(asc(employees.name));
}

/** The manager for a request: the employee's manager if the switch is on and the manager is active, else null (HR decides). */
export async function activeManagerOf(db: DbOrTx, emp: Employee, managersOn: boolean): Promise<Employee | null> {
  if (!managersOn || !emp.managerId) return null;
  const [m] = await db.select().from(employees).where(and(eq(employees.tenantId, emp.tenantId), eq(employees.id, emp.managerId), eq(employees.active, true)));
  return m ?? null;
}

/** Checks a manager choice for one employee (null = no manager). */
export async function assertManager(db: DbOrTx, tenantId: string, employeeId: string | null, managerId: string | null): Promise<void> {
  if (!managerId) return;
  if (managerId === employeeId) throw new UserError("An employee can't report to themselves.");
  const all = await db.select({ id: employees.id, managerId: employees.managerId, active: employees.active, name: employees.name }).from(employees).where(eq(employees.tenantId, tenantId));
  const m = all.find((e) => e.id === managerId);
  if (!m) throw new UserError("Choose the reporting manager from the list.");
  if (!m.active) throw new UserError(`${m.name} is not active and can't be a reporting manager.`);
  if (employeeId && wouldCycle(new Map(all.map((e) => [e.id, e.managerId])), employeeId, managerId)) {
    throw new UserError(`${m.name} already reports to this employee (directly or through others), so this would make a loop.`);
  }
}

/** Names of some employees, by id (for "Waiting for …" labels). */
export async function namesOf(db: DbOrTx, tenantId: string, ids: (string | null)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map();
  const rows = await db.select({ id: employees.id, name: employees.name }).from(employees).where(and(eq(employees.tenantId, tenantId), inArray(employees.id, want)));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Everyone who can be picked as a reporting manager: active employees of the tenant, any unit. */
export async function managerChoices(db: DbOrTx, tenantId: string) {
  return db
    .select({ id: employees.id, name: employees.name, code: employees.code, designation: employees.designation, unitName: units.name })
    .from(employees)
    .innerJoin(units, eq(units.id, employees.unitId))
    .where(and(eq(employees.tenantId, tenantId), eq(employees.active, true)))
    .orderBy(asc(units.code), asc(employees.name));
}
