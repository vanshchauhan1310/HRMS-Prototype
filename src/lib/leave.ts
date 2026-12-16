// Leave balances (PL, CL, SL …), when the tenant's `leave` switch is on.
//
// For one employee, one leave type and one leave year:
//   opening   = HR's opening for that year, else the carry-forward from last year (up to the type's maximum)
//   credited  = yearly: the full year at the start (part of it if the employee joined during the year)
//               monthly: days-per-year ÷ 12 for each month started, up to today
//   taken     = approved leave of that type in the year, counting working days only
//               (weekly offs and holidays inside a leave don't count)
//   pending   = phone requests waiting for HR
//   balance   = opening + credited − taken;   available = balance − pending
// A type with 0 days a year (e.g. leave without pay) keeps no balance and is never refused.
import { and, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { categories, entries, holidays, leaveOpenings, leaveTypes, tenants, units, type Category, type Employee, type LeaveType } from "@/db/schema";
import type { Features } from "./features";
import { UserError } from "./scope";
import { readSettings } from "./tenant-settings";
import { addDays, istDate, weekday } from "./time";

// ── Pure parts ──────────────────────────────────────────────────────

/** The calendar year a leave year starts in. startMonth 4 (April): 2027-02-10 → 2026. */
export function leaveYearOf(date: string, startMonth: number): number {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return m >= startMonth ? y : y - 1;
}

export function leaveYearRange(year: number, startMonth: number): { from: string; to: string } {
  const from = `${year}-${String(startMonth).padStart(2, "0")}-01`;
  const nextStart = startMonth === 1 ? `${year + 1}-01-01` : `${year + 1}-${String(startMonth).padStart(2, "0")}-01`;
  return { from, to: addDays(nextStart, -1) };
}

export function leaveYearLabel(year: number, startMonth: number): string {
  return startMonth === 1 ? String(year) : `${year}–${String((year + 1) % 100).padStart(2, "0")}`;
}

/** Whole months from the month of `a` to the month of `b`, both counted. */
function monthsInclusive(a: string, b: string): number {
  const ma = Number(a.slice(0, 4)) * 12 + Number(a.slice(5, 7));
  const mb = Number(b.slice(0, 4)) * 12 + Number(b.slice(5, 7));
  return mb - ma + 1;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const floorHalf = (n: number) => Math.floor(n * 2 + 1e-9) / 2;

export interface AccrualType {
  daysPerYear: number;
  accrual: "yearly" | "monthly";
}

/** Days credited in a leave year, as of `asOf`. */
export function credited(type: AccrualType, year: number, startMonth: number, joiningDate: string | null, asOf: string): number {
  if (type.daysPerYear <= 0) return 0;
  const { from, to } = leaveYearRange(year, startMonth);
  if (asOf < from) return 0;
  if (joiningDate && joiningDate > to) return 0;
  const start = joiningDate && joiningDate > from ? joiningDate : from;
  if (type.accrual === "yearly") {
    if (start === from) return type.daysPerYear;
    return floorHalf((type.daysPerYear * monthsInclusive(start, to)) / 12);
  }
  const until = asOf > to ? to : asOf;
  if (until < start) return 0;
  return round2((type.daysPerYear / 12) * monthsInclusive(start, until));
}

/** Working days from `from` to `to`: days that aren't a weekly off or holiday. */
export function countLeaveDays(from: string, to: string, isOff: (date: string) => boolean): number {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isOff(d)) n++;
  return n;
}

export interface Breakdown {
  type: Pick<LeaveType, "id" | "code" | "name" | "paid" | "daysPerYear" | "accrual" | "carryForwardMax">;
  year: number;
  opening: number;
  credited: number;
  taken: number;
  pending: number;
  balance: number;
  available: number;
  /** false for a type with no days a year: nothing is counted against it */
  tracked: boolean;
}

export interface LeaveFacts {
  startMonth: number;
  /** No leave year before this one is counted (when the tenant started on HRMS) */
  firstYear: number;
  joiningDate: string | null;
  /** HR openings: `${typeId}|${year}` → days */
  openings: Map<string, number>;
  /** Leave days of this employee: approved and pending, with their dates and type */
  leaves: { typeId: string; from: string; to: string; status: "approved" | "pending"; entryId: string }[];
  isOff: (date: string) => boolean;
}

function daysInYear(f: LeaveFacts, typeId: string, year: number, status: "approved" | "pending", skipEntryId?: string): number {
  const { from, to } = leaveYearRange(year, f.startMonth);
  let n = 0;
  for (const l of f.leaves) {
    if (l.typeId !== typeId || l.status !== status || l.entryId === skipEntryId) continue;
    let a = l.from < from ? from : l.from;
    if (f.joiningDate && a < f.joiningDate) a = f.joiningDate;
    const b = l.to > to ? to : l.to;
    if (a <= b) n += countLeaveDays(a, b, f.isOff);
  }
  return n;
}

export function breakdown(type: Breakdown["type"], year: number, asOf: string, f: LeaveFacts, skipEntryId?: string): Breakdown {
  const opening = openingOf(type, year, f);
  const cr = credited(type, year, f.startMonth, f.joiningDate, asOf);
  const taken = daysInYear(f, type.id, year, "approved", skipEntryId);
  const pending = daysInYear(f, type.id, year, "pending", skipEntryId);
  const balance = round2(opening + cr - taken);
  return { type, year, opening, credited: cr, taken, pending, balance, available: round2(balance - pending), tracked: type.daysPerYear > 0 };
}

function openingOf(type: Breakdown["type"], year: number, f: LeaveFacts): number {
  const set = f.openings.get(`${type.id}|${year}`);
  if (set !== undefined) return set;
  if (type.carryForwardMax <= 0 || type.daysPerYear <= 0 || year - 1 < f.firstYear) return 0;
  const last = leaveYearRange(year - 1, f.startMonth);
  if (f.joiningDate && f.joiningDate > last.to) return 0;
  const prev = breakdown(type, year - 1, last.to, f);
  return Math.min(Math.max(prev.balance, 0), type.carryForwardMax);
}

/** Leave types that apply to a category. */
export function typesFor(types: LeaveType[], category: Pick<Category, "id" | "leave">): LeaveType[] {
  if (!category.leave) return [];
  return types.filter((t) => t.active && (t.categoryIds.length === 0 || t.categoryIds.includes(category.id)));
}

export type LeaveChoice = { kind: "typed"; types: LeaveType[] } | { kind: "plain" };

/**
 * How an employee asks for leave (REQ-009): with a type and the balance check where the `leave` switch is on and
 * types apply to their category, else plain leave with no type and no balance kept.
 */
export function leaveChoice(f: Pick<Features, "leave">, category: Pick<Category, "id" | "leave"> | undefined, types: LeaveType[]): LeaveChoice {
  if (!f.leave || !category) return { kind: "plain" };
  const applies = typesFor(types, category);
  return applies.length ? { kind: "typed", types: applies } : { kind: "plain" };
}

// ── Loading ─────────────────────────────────────────────────────────

export async function leaveTypesForEmployee(db: DbOrTx, tenantId: string, emp: Employee): Promise<LeaveType[]> {
  const [[cat], types] = await Promise.all([
    db.select().from(categories).where(and(eq(categories.tenantId, tenantId), eq(categories.id, emp.categoryId))),
    db.select().from(leaveTypes).where(eq(leaveTypes.tenantId, tenantId)).orderBy(leaveTypes.sort, leaveTypes.code),
  ]);
  return cat ? typesFor(types, cat) : [];
}

export interface LeaveBook {
  startMonth: number;
  year: number;
  types: LeaveType[];
  /** employeeId → one row per leave type that applies to them */
  rows: Map<string, Breakdown[]>;
}

/** Balances of the leave year that holds `asOf`, for some employees of one tenant. */
export async function loadLeaveBook(db: DbOrTx, tenantId: string, emps: Employee[], asOf: string): Promise<LeaveBook> {
  const [[tenant], types, cats] = await Promise.all([
    db.select().from(tenants).where(eq(tenants.id, tenantId)),
    db.select().from(leaveTypes).where(eq(leaveTypes.tenantId, tenantId)).orderBy(leaveTypes.sort, leaveTypes.code),
    db.select().from(categories).where(eq(categories.tenantId, tenantId)),
  ]);
  const startMonth = readSettings(tenant?.settings).leaveYearStartMonth;
  const year = leaveYearOf(asOf, startMonth);
  const book: LeaveBook = { startMonth, year, types: types.filter((t) => t.active), rows: new Map() };
  if (emps.length === 0 || types.length === 0) return book;

  const firstYear = Math.min(year, leaveYearOf(istDate(tenant.createdAt), startMonth));
  const span = { from: leaveYearRange(firstYear, startMonth).from, to: leaveYearRange(year, startMonth).to };
  const empIds = emps.map((e) => e.id);
  const unitIds = [...new Set(emps.map((e) => e.unitId))];

  const [openRows, leaveRows, holRows, unitRows] = await Promise.all([
    db.select().from(leaveOpenings).where(and(eq(leaveOpenings.tenantId, tenantId), inArray(leaveOpenings.employeeId, empIds))),
    db
      .select()
      .from(entries)
      .where(
        and(
          eq(entries.tenantId, tenantId),
          inArray(entries.employeeId, empIds),
          eq(entries.type, "leave"),
          inArray(entries.status, ["approved", "pending"]),
          lte(entries.fromDate, span.to),
          gte(entries.toDate, span.from),
        ),
      ),
    db
      .select()
      .from(holidays)
      .where(and(eq(holidays.tenantId, tenantId), gte(holidays.date, span.from), lte(holidays.date, span.to), or(isNull(holidays.unitId), inArray(holidays.unitId, unitIds)))),
    db.select().from(units).where(and(eq(units.tenantId, tenantId), inArray(units.id, unitIds))),
  ]);
  const holidaySet = new Set(holRows.map((h) => `${h.unitId ?? "*"}|${h.date}`));
  const weeklyOff = new Map(unitRows.map((u) => [u.id, u.weeklyOff]));
  const catById = new Map(cats.map((c) => [c.id, c]));

  for (const emp of emps) {
    const cat = catById.get(emp.categoryId);
    if (!cat) continue;
    const applies = typesFor(types, cat);
    if (applies.length === 0) continue;
    const facts: LeaveFacts = {
      startMonth,
      firstYear,
      joiningDate: emp.joiningDate,
      openings: new Map(openRows.filter((o) => o.employeeId === emp.id).map((o) => [`${o.leaveTypeId}|${o.year}`, o.days])),
      leaves: leaveRows
        .filter((l) => l.employeeId === emp.id && l.leaveTypeId)
        .map((l) => ({ typeId: l.leaveTypeId!, from: l.fromDate, to: l.toDate, status: l.status as "approved" | "pending", entryId: l.id })),
      isOff: (d) => weekday(d) === weeklyOff.get(emp.unitId) || holidaySet.has(`*|${d}`) || holidaySet.has(`${emp.unitId}|${d}`),
    };
    book.rows.set(
      emp.id,
      applies.map((t) => breakdown(t, year, asOf, facts)),
    );
  }
  return book;
}

/**
 * Before saving or approving a leave: the type must apply to the employee, the dates must sit in one leave
 * year, and a tracked type must have enough available days. Returns the working days it uses.
 */
export async function checkLeaveFits(
  db: DbOrTx,
  tenantId: string,
  emp: Employee,
  input: { leaveTypeId: string; from: string; to: string; today: string; skipEntryId?: string },
): Promise<{ days: number; type: LeaveType }> {
  const [[tenant], [type], [cat], [unit]] = await Promise.all([
    db.select().from(tenants).where(eq(tenants.id, tenantId)),
    db.select().from(leaveTypes).where(and(eq(leaveTypes.tenantId, tenantId), eq(leaveTypes.id, input.leaveTypeId))),
    db.select().from(categories).where(eq(categories.id, emp.categoryId)),
    db.select().from(units).where(eq(units.id, emp.unitId)),
  ]);
  if (!type || !type.active) throw new UserError("Choose a leave type.");
  if (!cat || typesFor([type], cat).length === 0) throw new UserError(`${type.name} doesn't apply to the ${cat?.name ?? ""} category.`);
  const startMonth = readSettings(tenant?.settings).leaveYearStartMonth;
  const year = leaveYearOf(input.from, startMonth);
  if (leaveYearOf(input.to, startMonth) !== year) {
    throw new UserError(`This leave crosses into the next leave year (from ${leaveYearRange(year + 1, startMonth).from}). Split it in two.`);
  }
  const range = leaveYearRange(year, startMonth);
  const firstYear = Math.min(year, leaveYearOf(istDate(tenant.createdAt), startMonth));
  const [holRows, leaveRows, openRows] = await Promise.all([
    db
      .select()
      .from(holidays)
      .where(and(eq(holidays.tenantId, tenantId), gte(holidays.date, leaveYearRange(firstYear, startMonth).from), lte(holidays.date, range.to), or(isNull(holidays.unitId), eq(holidays.unitId, emp.unitId)))),
    db
      .select()
      .from(entries)
      .where(and(eq(entries.tenantId, tenantId), eq(entries.employeeId, emp.id), eq(entries.type, "leave"), inArray(entries.status, ["approved", "pending"]))),
    db.select().from(leaveOpenings).where(and(eq(leaveOpenings.tenantId, tenantId), eq(leaveOpenings.employeeId, emp.id))),
  ]);
  const holidaySet = new Set(holRows.map((h) => h.date));
  const isOff = (d: string) => weekday(d) === unit?.weeklyOff || holidaySet.has(d);
  const days = countLeaveDays(input.from, input.to, isOff);
  if (days === 0) throw new UserError("Those dates are all weekly offs or holidays: no leave is needed.");
  if (type.daysPerYear <= 0) return { days, type };

  const facts: LeaveFacts = {
    startMonth,
    firstYear,
    joiningDate: emp.joiningDate,
    openings: new Map(openRows.map((o) => [`${o.leaveTypeId}|${o.year}`, o.days])),
    leaves: leaveRows
      .filter((l) => l.leaveTypeId)
      .map((l) => ({ typeId: l.leaveTypeId!, from: l.fromDate, to: l.toDate, status: l.status as "approved" | "pending", entryId: l.id })),
    isOff,
  };
  const asOf = input.from > input.today ? input.from : input.today;
  const b = breakdown(type, year, asOf, facts, input.skipEntryId);
  if (b.available < days) {
    throw new UserError(`${type.code}: ${days} day${days === 1 ? "" : "s"} asked, ${Math.max(b.available, 0)} available${b.pending ? ` (${b.pending} waiting for approval)` : ""}.`);
  }
  return { days, type };
}
