// Builds the attendance sheet (employee × day) for some units and dates.
// Open and verified months are computed live from punches and entries; locked months come from their frozen copy.
import { and, asc, eq, gte, inArray, isNull, lt, lte, or } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import {
  attendanceDays,
  categories,
  employees,
  entries,
  holidays,
  leaveTypes,
  monthLocks,
  punches,
  shifts,
  tenants,
  units,
  type Employee,
  type Unit,
} from "@/db/schema";
import { loadFeatures } from "./features";
import { computeDay, isDayEntryType, labelPunches, lateEarly, type DayEntryType, type DayResult, type OtRule } from "./rules";
import { readSettings } from "./tenant-settings";
import type { PunchSource } from "./today";
import { addDays, dateLabel, hhmm, isDate, istDate, istMinutes, istStart, monthOf, weekday } from "./time";

export const DEFAULT_SHIFT_MINUTES = 510; // 09:00–17:30
/** An employee with no shift is measured against 09:00–17:30 (P-008). */
export const DEFAULT_SHIFT: ShiftWindow = { startMin: 540, endMin: 1050 };

export interface ShiftWindow {
  startMin: number;
  endMin: number;
}

export interface DayCell extends DayResult {
  date: string;
  /** Minutes late against the shift: null = not measured, 0 = on time */
  lateMin: number | null;
  /** Minutes left early against the shift: null = not measured, 0 = on time */
  earlyMin: number | null;
  /** No status: a future day, or before the employee joined */
  blank: boolean;
  entryId: string | null;
  /** Comes from a locked month */
  locked: boolean;
}

export interface Sheet {
  employees: Employee[];
  units: Map<string, Unit>;
  dates: string[];
  /** employeeId → date → cell */
  cells: Map<string, Map<string, DayCell>>;
  /** Categories that earn OT here (empty when the overtime switch is off) */
  otCategoryIds: Set<string>;
  /** employeeId → shift length in minutes */
  shiftMinutes: Map<string, number>;
  /** employeeId → shift window (IST minutes) used for late and early */
  shiftWindow: Map<string, ShiftWindow>;
  /** The tenant's grace for late and early, in minutes */
  graceMin: number;
}

export function shiftLength(startMin: number, endMin: number): number {
  const len = endMin - startMin;
  return len > 0 ? len : len + 1440;
}

export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const BLANK: Omit<DayCell, "date"> = {
  status: "absent",
  inAt: null,
  outAt: null,
  workedMin: 0,
  otMin: 0,
  missingPunch: false,
  offReason: null,
  offDayWork: false,
  leaveCode: null,
  regularised: false,
  pairs: [],
  openIn: null,
  lateMin: null,
  earlyMin: null,
  blank: true,
  entryId: null,
  locked: false,
};

export async function loadSheet(
  db: DbOrTx,
  opts: { tenantId: string; unitIds: string[]; from: string; to: string; today: string; employeeIds?: string[] },
): Promise<Sheet> {
  const { tenantId, unitIds, from, to, today } = opts;
  const dates = datesBetween(from, to);
  const empty: Sheet = {
    employees: [],
    units: new Map(),
    dates,
    cells: new Map(),
    otCategoryIds: new Set(),
    shiftMinutes: new Map(),
    shiftWindow: new Map(),
    graceMin: 0,
  };
  if (unitIds.length === 0 || dates.length === 0) return empty;

  const empWhere = [eq(employees.tenantId, tenantId), inArray(employees.unitId, unitIds), eq(employees.active, true)];
  if (opts.employeeIds) {
    if (opts.employeeIds.length === 0) return empty;
    empWhere.push(inArray(employees.id, opts.employeeIds));
  }
  const emps = await db.select().from(employees).where(and(...empWhere)).orderBy(asc(employees.code));
  const unitRows = await db.select().from(units).where(and(eq(units.tenantId, tenantId), inArray(units.id, unitIds)));
  const unitMap = new Map(unitRows.map((u) => [u.id, u]));
  if (emps.length === 0) return { ...empty, units: unitMap };
  const empIds = emps.map((e) => e.id);

  const shiftIds = [...new Set(emps.map((e) => e.shiftId).filter((x): x is string => !!x))];
  const shiftRows = shiftIds.length
    ? await db.select().from(shifts).where(and(eq(shifts.tenantId, tenantId), inArray(shifts.id, shiftIds)))
    : [];
  const shiftById = new Map(shiftRows.map((s) => [s.id, s]));

  const holidayRows = await db
    .select()
    .from(holidays)
    .where(
      and(
        eq(holidays.tenantId, tenantId),
        gte(holidays.date, from),
        lte(holidays.date, to),
        or(isNull(holidays.unitId), inArray(holidays.unitId, unitIds)),
      ),
    );
  const holidaySet = new Set(holidayRows.map((h) => `${h.unitId ?? "*"}|${h.date}`));

  const punchRows = await db
    .select({ employeeId: punches.employeeId, at: punches.at })
    .from(punches)
    .where(
      and(
        eq(punches.tenantId, tenantId),
        inArray(punches.employeeId, empIds),
        isNull(punches.voidedAt),
        gte(punches.at, istStart(from)),
        lt(punches.at, istStart(addDays(to, 1))),
      ),
    );
  const punchMap = new Map<string, Date[]>();
  for (const p of punchRows) {
    const key = `${p.employeeId}|${istDate(p.at)}`;
    const list = punchMap.get(key);
    if (list) list.push(p.at);
    else punchMap.set(key, [p.at]);
  }

  // Only approved entries count; a phone request still waiting doesn't change the day.
  // Leave, comp-off and on-duty decide the day; a regularisation marks a present day; a comp-off claim changes nothing.
  const entryRows = await db
    .select({ id: entries.id, employeeId: entries.employeeId, type: entries.type, fromDate: entries.fromDate, toDate: entries.toDate, leaveCode: leaveTypes.code })
    .from(entries)
    .leftJoin(leaveTypes, eq(leaveTypes.id, entries.leaveTypeId))
    .where(
      and(
        eq(entries.tenantId, tenantId),
        inArray(entries.employeeId, empIds),
        eq(entries.status, "approved"),
        lte(entries.fromDate, to),
        gte(entries.toDate, from),
      ),
    )
    .orderBy(asc(entries.createdAt));
  const entryMap = new Map<string, { type: DayEntryType; id: string; leaveCode: string | null }>();
  const regularised = new Set<string>();
  for (const e of entryRows) {
    const start = e.fromDate < from ? from : e.fromDate;
    const end = e.toDate > to ? to : e.toDate;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (isDayEntryType(e.type)) entryMap.set(`${e.employeeId}|${d}`, { type: e.type, id: e.id, leaveCode: e.leaveCode });
      else if (e.type === "regularise") regularised.add(`${e.employeeId}|${d}`);
    }
  }

  // OT: only categories that earn it, and only with the overtime switch on.
  const [features, [tenantRow], catRows] = await Promise.all([
    loadFeatures(db, tenantId),
    db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)),
    db.select({ id: categories.id, earnsOt: categories.earnsOt }).from(categories).where(eq(categories.tenantId, tenantId)),
  ]);
  const settings = readSettings(tenantRow?.settings);
  const otRule: OtRule = { minMinutes: settings.otMinMinutes, stepMinutes: settings.otStepMinutes };
  const otCats = new Set(features.overtime ? catRows.filter((c) => c.earnsOt).map((c) => c.id) : []);

  const months = [...new Set(dates.map(monthOf))];
  const lockRows = await db
    .select()
    .from(monthLocks)
    .where(
      and(eq(monthLocks.tenantId, tenantId), inArray(monthLocks.unitId, unitIds), inArray(monthLocks.month, months), eq(monthLocks.status, "locked")),
    );
  const lockedSet = new Set(lockRows.map((l) => `${l.unitId}|${l.month}`));
  const snapshot = new Map<string, typeof attendanceDays.$inferSelect>();
  if (lockRows.length) {
    const snapRows = await db
      .select()
      .from(attendanceDays)
      .where(
        and(
          eq(attendanceDays.tenantId, tenantId),
          inArray(attendanceDays.employeeId, empIds),
          gte(attendanceDays.date, from),
          lte(attendanceDays.date, to),
        ),
      );
    for (const r of snapRows) snapshot.set(`${r.employeeId}|${r.date}`, r);
  }

  const cells = new Map<string, Map<string, DayCell>>();
  const shiftMinutes = new Map<string, number>();
  const shiftWindow = new Map<string, ShiftWindow>();
  const graceMin = settings.graceMin;
  const nowMin = istMinutes(new Date());
  for (const emp of emps) {
    const shift = emp.shiftId ? shiftById.get(emp.shiftId) : undefined;
    const window: ShiftWindow = shift ? { startMin: shift.startMin, endMin: shift.endMin } : { ...DEFAULT_SHIFT };
    const shiftLen = (shift && shiftLength(shift.startMin, shift.endMin)) || DEFAULT_SHIFT_MINUTES;
    shiftMinutes.set(emp.id, shiftLen);
    shiftWindow.set(emp.id, window);
    const unit = unitMap.get(emp.unitId);
    const row = new Map<string, DayCell>();
    for (const date of dates) {
      const key = `${emp.id}|${date}`;
      if (date > today || (emp.joiningDate && date < emp.joiningDate)) {
        row.set(date, { ...BLANK, date });
        continue;
      }
      if (lockedSet.has(`${emp.unitId}|${monthOf(date)}`)) {
        const s = snapshot.get(key);
        row.set(
          date,
          s
            ? {
                date,
                status: s.status,
                inAt: s.inAt,
                outAt: s.outAt,
                workedMin: s.workedMin,
                otMin: s.otMin,
                missingPunch: s.missingPunch,
                offReason: (s.offReason as DayCell["offReason"]) ?? null,
                offDayWork: s.status === "present" && !!s.offReason,
                leaveCode: s.leaveCode,
                regularised: s.regularised,
                // Rebuilt from the frozen row: one pair, open when the out-punch was missing.
                pairs: s.inAt ? [{ inAt: s.inAt, outAt: s.outAt }] : [],
                openIn: s.inAt && !s.outAt && s.missingPunch ? s.inAt : null,
                lateMin: s.lateMin ?? null,
                earlyMin: s.earlyMin ?? null,
                blank: false,
                entryId: null,
                locked: true,
              }
            : { ...BLANK, date, locked: true },
        );
        continue;
      }
      const holiday = holidaySet.has(`*|${date}`) || holidaySet.has(`${emp.unitId}|${date}`);
      const weeklyOff = unit ? weekday(date) === unit.weeklyOff : false;
      const entry = entryMap.get(key) ?? null;
      const isToday = date === today;
      const result = computeDay({
        punches: punchMap.get(key) ?? [],
        entry: entry ? { type: entry.type, leaveCode: entry.leaveCode } : null,
        regularised: regularised.has(key),
        off: holiday ? "holiday" : weeklyOff ? "weekly" : null,
        shiftMinutes: shiftLen,
        ot: otCats.has(emp.categoryId) ? otRule : null,
        isToday,
      });
      const marks = lateEarly({ day: result, shift: window, graceMin, isToday, nowMin });
      row.set(date, { ...result, ...marks, date, blank: false, entryId: entry?.id ?? null, locked: false });
    }
    cells.set(emp.id, row);
  }
  return { employees: emps, units: unitMap, dates, cells, otCategoryIds: otCats, shiftMinutes, shiftWindow, graceMin };
}

/** Per-employee totals for a range */
export interface Totals {
  present: number;
  absent: number;
  leave: number;
  comp_off: number;
  on_duty: number;
  off: number;
  missing: number;
  /** Present days that were regularised (already counted in present) */
  regularised: number;
  otMin: number;
  workedMin: number;
  /** Days with lateMin > 0 (null counts as neither) */
  late: number;
  /** Days with earlyMin > 0 */
  early: number;
}

export function totalsOf(row: Map<string, DayCell> | undefined): Totals {
  const t: Totals = { present: 0, absent: 0, leave: 0, comp_off: 0, on_duty: 0, off: 0, missing: 0, regularised: 0, otMin: 0, workedMin: 0, late: 0, early: 0 };
  if (!row) return t;
  for (const c of row.values()) {
    if (c.blank) continue;
    t[c.status] += 1;
    if (c.missingPunch) t.missing += 1;
    if (c.regularised) t.regularised += 1;
    if ((c.lateMin ?? 0) > 0) t.late += 1;
    if ((c.earlyMin ?? 0) > 0) t.early += 1;
    t.otMin += c.otMin;
    t.workedMin += c.workedMin;
  }
  return t;
}

/**
 * A date range from raw query values: `to` defaults to (and is capped at) today, `from` to the first of `to`'s month;
 * a `from` after `to` becomes `to`; a range over `maxDays` days keeps its last `maxDays` days.
 */
export function rangeFor(fromRaw: unknown, toRaw: unknown, today: string, maxDays = 62): { from: string; to: string; note: string | null } {
  const to = isDate(toRaw) && toRaw <= today ? toRaw : today;
  let from = isDate(fromRaw) ? fromRaw : `${monthOf(to)}-01`;
  if (from > to) from = to;
  const earliest = addDays(to, -(maxDays - 1));
  if (from < earliest) return { from: earliest, to, note: `Shown the last ${maxDays} days up to ${dateLabel(to)}.` };
  return { from, to, note: null };
}

export interface PunchTime {
  time: string;
  /** In/Out by order among the counted punches (as `pairPunches`); null for a double read that isn't counted */
  label: "In" | "Out" | null;
  /** where the punch came from, when the caller passed it (REQ-020 #6) */
  source?: PunchSource;
}

/** Punch times grouped by IST day, in time order, each labelled In/Out (double reads null), with the source when given. */
export function punchTimesByDay(punchList: (Date | { at: Date; source: PunchSource })[]): Map<string, PunchTime[]> {
  const items = punchList.map((p) => (p instanceof Date ? { at: p, source: undefined } : p));
  const byDay = new Map<string, { at: Date; source?: PunchSource }[]>();
  for (const p of items.sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const d = istDate(p.at);
    const list = byDay.get(d);
    if (list) list.push(p);
    else byDay.set(d, [p]);
  }
  const out = new Map<string, PunchTime[]>();
  for (const [d, list] of byDay) {
    const labels = labelPunches(list.map((p) => p.at));
    out.set(
      d,
      list.map((p, i) => (p.source ? { time: hhmm(p.at), label: labels[i], source: p.source } : { time: hhmm(p.at), label: labels[i] })),
    );
  }
  return out;
}

/** A day the employee applied for: leave, comp-off or on-duty, waiting or approved (REQ-026). */
export interface AppliedDay {
  type: "leave" | "comp_off" | "on_duty";
  /** Leave type code (PL, CL …), "CO" or "OD" */
  code: string;
  status: "pending" | "approved";
}

export interface AppliedRow {
  type: string;
  status: string;
  fromDate: string;
  toDate: string;
  leaveCode: string | null;
}

/** Spread applied entries over their days, clipped to from..to. Approved beats waiting; otherwise the later row wins (rows oldest first). */
export function spreadApplied(rows: AppliedRow[], from: string, to: string): Map<string, AppliedDay> {
  const out = new Map<string, AppliedDay>();
  for (const r of rows) {
    if (r.type !== "leave" && r.type !== "comp_off" && r.type !== "on_duty") continue;
    if (r.status !== "pending" && r.status !== "approved") continue;
    const day: AppliedDay = { type: r.type, status: r.status, code: r.type === "comp_off" ? "CO" : r.type === "on_duty" ? "OD" : (r.leaveCode ?? "LV").toUpperCase() };
    const start = r.fromDate < from ? from : r.fromDate;
    const end = r.toDate > to ? to : r.toDate;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const had = out.get(d);
      if (had?.status === "approved" && day.status === "pending") continue;
      out.set(d, day);
    }
  }
  return out;
}

/** One employee's applied leave / comp-off / on-duty days in a range, for the phone calendar. */
export async function appliedDays(db: DbOrTx, tenantId: string, employeeId: string, from: string, to: string): Promise<Map<string, AppliedDay>> {
  const rows = await db
    .select({ type: entries.type, status: entries.status, fromDate: entries.fromDate, toDate: entries.toDate, leaveCode: leaveTypes.code })
    .from(entries)
    .leftJoin(leaveTypes, eq(leaveTypes.id, entries.leaveTypeId))
    .where(
      and(
        eq(entries.tenantId, tenantId),
        eq(entries.employeeId, employeeId),
        inArray(entries.type, ["leave", "comp_off", "on_duty"]),
        inArray(entries.status, ["pending", "approved"]),
        lte(entries.fromDate, to),
        gte(entries.toDate, from),
      ),
    )
    .orderBy(asc(entries.createdAt));
  return spreadApplied(rows, from, to);
}

/** One punch on the phone calendar's day timeline (REQ-031). */
export interface TimelineStep {
  time: string;
  label: "In" | "Out" | null;
  source: PunchSource;
  /** Minutes since the previous counted punch: worked (In → Out) or a break (Out → In) */
  gapMin?: number;
  gapKind?: "worked" | "break";
}

/** A day's punches in order, with the worked stretches and breaks between them. Double reads are kept but not counted. */
export function dayTimeline(punchList: { at: Date; source: PunchSource }[]): TimelineStep[] {
  const sorted = [...punchList].sort((a, b) => a.at.getTime() - b.at.getTime());
  const labels = labelPunches(sorted.map((p) => p.at));
  let prev: { at: Date; label: "In" | "Out" } | null = null;
  return sorted.map((p, i) => {
    const label = labels[i];
    const step: TimelineStep = { time: hhmm(p.at), label, source: p.source };
    if (!label) return step;
    if (prev && prev.label !== label) {
      step.gapMin = Math.round((p.at.getTime() - prev.at.getTime()) / 60_000);
      step.gapKind = label === "Out" ? "worked" : "break";
    }
    prev = { at: p.at, label };
    return step;
  });
}

/** One employee's punches on one day, for the timeline (REQ-031 #4). */
export async function punchesOnDay(db: DbOrTx, tenantId: string, employeeId: string, date: string): Promise<{ at: Date; source: PunchSource }[]> {
  return db
    .select({ at: punches.at, source: punches.source })
    .from(punches)
    .where(and(eq(punches.tenantId, tenantId), eq(punches.employeeId, employeeId), isNull(punches.voidedAt), gte(punches.at, istStart(date)), lt(punches.at, istStart(addDays(date, 1)))))
    .orderBy(asc(punches.at));
}
