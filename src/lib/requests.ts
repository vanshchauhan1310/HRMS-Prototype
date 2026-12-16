// Requests from the phone: leave, comp-off (take a day / claim one), on-duty, regularisation and missed-punch fixes.
//
// Who decides:
//   - the employee's reporting manager, when the managers switch is on and the employee has an active manager;
//   - else HR (Unit HR for its unit, HR Admin for all).
// HR is the super user: it can decide every request in its units, also one still waiting for a manager
// (the manager is away or not answering). The decision records who decided: the manager or the HR user.
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db";
import { categories, employees, entries, leaveTypes, punches, tenants, type Employee, type Entry, type EntryType } from "@/db/schema";
import { loadSheet } from "./attendance";
import { audit, type Actor } from "./audit";
import { compOffDays, compOffTracked, loadCompOff } from "./compoff";
import { loadFeatures, type Features } from "./features";
import { employeeInScope, type HrCtx } from "./hrctx";
import { checkLeaveFits, leaveChoice } from "./leave";
import { assertEditable, monthState } from "./months";
import { assertNoOverlap } from "./ops-attendance";
import { activeManagerOf } from "./people";
import { compOffClaimProblem, DUPLICATE_WINDOW_MINUTES, ENTRY_LABEL, labelPunches, punchFixLabel, punchFixProblem, regulariseProblem } from "./rules";
import { Forbidden, isOwnRecord, UserError } from "./scope";
import { readSettings } from "./tenant-settings";
import { addDays, dateLabel, hhmm, isDate, istAt, istDate, istStart, monthOf, parseHhmm, weekOf } from "./time";

export type RequestKind = EntryType;
export const REQUEST_KINDS: RequestKind[] = ["leave", "comp_off", "comp_off_claim", "on_duty", "regularise", "punch_fix"];
export const MAX_REQUEST_DAYS = 62;
/** How far back a request may go */
export const REQUEST_DAYS_BACK = 30;

export interface RequestRights {
  leave: boolean;
  comp_off: boolean;
  comp_off_claim: boolean;
  on_duty: boolean;
  regularise: boolean;
  punch_fix: boolean;
}

/**
 * What an employee may ask for: the switch, and for comp-off their category's leave flag.
 * Leave is open to every employee, whatever the switches and category (REQ-009): with a type and balance where
 * `leaveChoice` is typed, else plain leave. `leave.requests` no longer changes anything.
 */
export function requestRights(f: Features, category: { leave: boolean } | undefined): RequestRights {
  const compOff = compOffTracked(f, category);
  return {
    leave: true,
    comp_off: compOff,
    comp_off_claim: compOff,
    on_duty: f["employee-app.on-duty"],
    regularise: f["employee-app.regularise"],
    punch_fix: f["employee-app.punch-fix"],
  };
}

/** Any request kind is on: the phone shows the Requests tab, HR the Requests inbox. Always, since leave is open to all (REQ-009). */
export function anyRequests(_f: Features): boolean {
  return true;
}

const needNote = (note: string) => {
  const n = note.trim();
  if (n.length < 3) throw new UserError("Write a short reason (at least 3 letters).");
  return n;
};

export interface SubmitInput {
  kind: RequestKind;
  from: string;
  to?: string;
  note: string;
  leaveTypeId?: string;
  /** HH:MM, for a missed-punch fix (REQ-019) */
  time?: string;
  today: string;
}

/** One day of the employee's sheet, with the shift length. */
async function dayOf(db: DbOrTx, emp: Employee, date: string, today: string) {
  const sheet = await loadSheet(db, { tenantId: emp.tenantId, unitIds: [emp.unitId], from: date, to: date, today, employeeIds: [emp.id] });
  return { cell: sheet.cells.get(emp.id)?.get(date), shift: sheet.shiftMinutes.get(emp.id) ?? 510 };
}

/** Pending or approved entries of one kind in the Monday–Sunday week of `date` (regularisations; missed-punch fixes, REQ-019). */
async function kindInWeek(db: DbOrTx, emp: Employee, kind: "regularise" | "punch_fix", date: string, skipEntryId?: string) {
  const w = weekOf(date);
  return db
    .select({ id: entries.id, fromDate: entries.fromDate, punchAt: entries.punchAt })
    .from(entries)
    .where(
      and(
        eq(entries.tenantId, emp.tenantId),
        eq(entries.employeeId, emp.id),
        eq(entries.type, kind),
        inArray(entries.status, ["approved", "pending"]),
        gte(entries.fromDate, w.from),
        lte(entries.fromDate, w.to),
        ...(skipEntryId ? [ne(entries.id, skipEntryId)] : []),
      ),
    );
}

async function regularisedInWeek(db: DbOrTx, emp: Employee, date: string, skipEntryId?: string): Promise<number> {
  return (await kindInWeek(db, emp, "regularise", date, skipEntryId)).length;
}

/** The day's non-voided punch times, in order (one query). */
async function punchesOn(db: DbOrTx, emp: Employee, date: string): Promise<Date[]> {
  const rows = await db
    .select({ at: punches.at })
    .from(punches)
    .where(and(eq(punches.tenantId, emp.tenantId), eq(punches.employeeId, emp.id), isNull(punches.voidedAt), gte(punches.at, istStart(date)), lt(punches.at, istStart(addDays(date, 1)))))
    .orderBy(asc(punches.at));
  return rows.map((r) => r.at);
}

/** The type-specific checks, for a new request and again when it is approved. Returns the days it covers. */
async function checkKind(
  db: DbOrTx,
  emp: Employee,
  e: { kind: RequestKind; from: string; to: string; leaveTypeId?: string | null; today: string; punchAt?: Date | null },
  f: Features,
  tracked: boolean,
  skipEntryId?: string,
): Promise<{ days: number; leaveTypeId: string | null; leaveCode: string | null }> {
  switch (e.kind) {
    case "leave": {
      if (!e.leaveTypeId) return { days: e.to >= e.from ? Math.round((Date.parse(e.to) - Date.parse(e.from)) / 864e5) + 1 : 0, leaveTypeId: null, leaveCode: null };
      const fit = await checkLeaveFits(db, emp.tenantId, emp, { leaveTypeId: e.leaveTypeId, from: e.from, to: e.to, today: e.today, skipEntryId });
      return { days: fit.days, leaveTypeId: fit.type.id, leaveCode: fit.type.code };
    }
    case "on_duty":
      return { days: Math.round((Date.parse(e.to) - Date.parse(e.from)) / 864e5) + 1, leaveTypeId: null, leaveCode: null };
    case "comp_off": {
      const days = await compOffDays(db, emp, e.from, e.to);
      if (days === 0) throw new UserError("Those dates are all weekly offs or holidays: no comp-off is needed.");
      if (tracked) {
        const bal = (await loadCompOff(db, emp.tenantId, [emp], f, skipEntryId)).get(emp.id);
        const available = bal?.available ?? 0;
        if (available < days) {
          throw new UserError(`Comp-off: ${days} day${days === 1 ? "" : "s"} asked, ${Math.max(available, 0)} available.${bal?.claimsWaiting ? ` ${bal.claimsWaiting} claim${bal.claimsWaiting === 1 ? " is" : "s are"} still waiting for approval.` : ""}`);
        }
      }
      return { days, leaveTypeId: null, leaveCode: null };
    }
    case "regularise": {
      const { cell, shift } = await dayOf(db, emp, e.from, e.today);
      const problem = cell ? regulariseProblem(cell, shift) : "There is no attendance for this day yet.";
      if (problem) throw new UserError(problem);
      return { days: 1, leaveTypeId: null, leaveCode: null };
    }
    case "comp_off_claim": {
      const { cell } = await dayOf(db, emp, e.from, e.today);
      const problem = cell ? compOffClaimProblem(cell) : "There is no attendance for this day yet.";
      if (problem) throw new UserError(problem);
      return { days: 1, leaveTypeId: null, leaveCode: null };
    }
    case "punch_fix": {
      if (!e.punchAt) throw new UserError("Give the time of the missed punch.");
      const [{ cell }, dayPunches] = await Promise.all([dayOf(db, emp, e.from, e.today), punchesOn(db, emp, e.from)]);
      const problem = punchFixProblem({ cell, dayPunches, at: e.punchAt, now: new Date(), date: e.from });
      if (problem) throw new UserError(problem);
      return { days: 1, leaveTypeId: null, leaveCode: null };
    }
  }
}

/**
 * An employee sends a request from the phone (`/m`). It waits for their manager, or for HR. The optional `by` / `via`
 * record another actor in the audit row; the app doesn't use them now.
 */
export async function submitRequest(
  db: Db,
  emp: Employee,
  input: SubmitInput,
  opts: { by?: Actor; via?: string } = {},
): Promise<{ id: string; days: number; approver: string }> {
  const [features, [cat], [tenant]] = await Promise.all([
    loadFeatures(db, emp.tenantId),
    db.select().from(categories).where(and(eq(categories.tenantId, emp.tenantId), eq(categories.id, emp.categoryId))),
    db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, emp.tenantId)),
  ]);
  const kind = input.kind;
  if (!REQUEST_KINDS.includes(kind)) throw new UserError("Choose what to ask for.");
  const rights = requestRights(features, cat);
  if (!rights[kind]) throw new UserError(`${ENTRY_LABEL[kind]} requests are not on for you. Ask HR.`);
  const note = needNote(input.note);
  const single = kind === "regularise" || kind === "comp_off_claim" || kind === "punch_fix";
  const from = input.from;
  const to = single ? from : input.to || from;
  if (!isDate(from) || !isDate(to)) throw new UserError("Pick the date.");
  if (to < from) throw new UserError("The end date is before the start date.");
  if (addDays(from, MAX_REQUEST_DAYS - 1) < to) throw new UserError(`One request can cover at most ${MAX_REQUEST_DAYS} days.`);
  if (from < addDays(input.today, -REQUEST_DAYS_BACK)) throw new UserError(`For a date more than ${REQUEST_DAYS_BACK} days back, ask HR.`);
  if (single && from > input.today) {
    throw new UserError(
      kind === "regularise"
        ? "You can regularise a day only once it has started."
        : kind === "punch_fix"
          ? "You can fix a missed punch only for a day that has started."
          : "You can claim a comp-off only for a day already worked.",
    );
  }
  let punchAt: Date | null = null;
  if (kind === "punch_fix") {
    const minutes = parseHhmm(input.time ?? "");
    if (minutes === null) throw new UserError("Give the time of the missed punch.");
    punchAt = istAt(from, minutes);
  }
  await assertEditable(db, emp.tenantId, emp.unitId, from, to);

  if (kind === "comp_off_claim") {
    const [dup] = await db
      .select({ id: entries.id })
      .from(entries)
      .where(and(eq(entries.tenantId, emp.tenantId), eq(entries.employeeId, emp.id), eq(entries.type, "comp_off_claim"), eq(entries.fromDate, from), inArray(entries.status, ["approved", "pending"])));
    if (dup) throw new UserError(`A comp-off for ${dateLabel(from)} is already claimed.`);
  } else {
    await assertNoOverlap(db, emp.tenantId, emp, from, to);
  }
  if (kind === "regularise") {
    const perWeek = readSettings(tenant?.settings).regularisePerWeek;
    const used = await regularisedInWeek(db, emp, from);
    if (used >= perWeek) {
      const w = weekOf(from);
      throw new UserError(
        `You can regularise ${perWeek} day${perWeek === 1 ? "" : "s"} a week. The week ${dateLabel(w.from)} – ${dateLabel(w.to)} already has ${used}.`,
      );
    }
  }
  if (kind === "punch_fix" && punchAt) {
    // One query for the week's fixes: the same-time duplicate and the weekly limit (REQ-019 #6).
    const perWeek = readSettings(tenant?.settings).punchFixPerWeek;
    const week = await kindInWeek(db, emp, "punch_fix", from);
    const at = punchAt;
    const dup = week.find((w) => w.fromDate === from && w.punchAt && Math.abs(w.punchAt.getTime() - at.getTime()) < DUPLICATE_WINDOW_MINUTES * 60_000);
    if (dup?.punchAt) throw new UserError(`You already asked for a punch at ${hhmm(dup.punchAt)} on ${dateLabel(from)}.`);
    if (week.length >= perWeek) {
      const w = weekOf(from);
      throw new UserError(
        `You can fix ${perWeek} missed punch${perWeek === 1 ? "" : "es"} a week. The week ${dateLabel(w.from)} – ${dateLabel(w.to)} already has ${week.length}.`,
      );
    }
  }
  if (kind === "leave") {
    // Typed (leave on and types for the category): a type is required and the balance is checked.
    // Plain (everyone else): no type and no balance kept (REQ-009).
    const types = features.leave ? await db.select().from(leaveTypes).where(eq(leaveTypes.tenantId, emp.tenantId)) : [];
    const choice = leaveChoice(features, cat, types);
    if (choice.kind === "typed" && !input.leaveTypeId) throw new UserError("Choose the leave type.");
    if (choice.kind === "plain" && input.leaveTypeId) throw new UserError("Leave types are not on for you.");
  }
  const checked = await checkKind(db, emp, { kind, from, to, leaveTypeId: input.leaveTypeId, today: input.today, punchAt }, features, rights.comp_off);
  const manager = await activeManagerOf(db, emp, features.managers);

  const id = await db.transaction(async (tx) => {
    const [e] = await tx
      .insert(entries)
      .values({ tenantId: emp.tenantId, employeeId: emp.id, type: kind, leaveTypeId: checked.leaveTypeId, fromDate: from, toDate: to, note, status: "pending", source: "employee", punchAt })
      .returning({ id: entries.id });
    await audit(tx, emp.tenantId, opts.by ?? { kind: "employee", id: emp.id, name: emp.name }, {
      action: `${kind}.request`,
      entity: "entry",
      entityId: e.id,
      employeeId: emp.id,
      date: from,
      details: {
        from,
        to,
        days: checked.days,
        leave: checked.leaveCode,
        waitsFor: manager ? manager.name : "HR",
        ...(punchAt ? { time: hhmm(punchAt) } : {}),
        ...(opts.via ? { via: opts.via } : {}),
      },
      reason: note,
    });
    return e.id;
  });
  return { id, days: checked.days, approver: manager ? manager.name : "HR" };
}

/** The employee cancels their own request while it is waiting (`by`: optional other actor for the audit row). */
export async function cancelRequest(db: Db, emp: Employee, entryId: string, by?: Actor): Promise<EntryType> {
  return db.transaction(async (tx) => {
    const res = await tx
      .update(entries)
      .set({ status: "cancelled", decidedAt: new Date(), decisionNote: "Cancelled by the employee" })
      .where(and(eq(entries.tenantId, emp.tenantId), eq(entries.employeeId, emp.id), eq(entries.id, entryId), eq(entries.status, "pending")))
      .returning();
    if (!res.length) throw new UserError("That request is no longer waiting.");
    await audit(tx, emp.tenantId, by ?? { kind: "employee", id: emp.id, name: emp.name }, { action: `${res[0].type}.cancel`, entity: "entry", entityId: entryId, employeeId: emp.id, date: res[0].fromDate });
    return res[0].type;
  });
}

export type Decider = { kind: "hr"; ctx: HrCtx } | { kind: "manager"; manager: Employee; today: string };

/** The manager (from the phone) or HR approves or rejects a request. Rejecting needs a reason. */
export async function decideRequest(db: Db, who: Decider, input: { entryId: string; approve: boolean; note: string }): Promise<Entry> {
  const tenantId = who.kind === "hr" ? who.ctx.tenantId : who.manager.tenantId;
  const today = who.kind === "hr" ? who.ctx.today : who.today;
  const [e] = await db.select().from(entries).where(and(eq(entries.tenantId, tenantId), eq(entries.id, input.entryId), eq(entries.status, "pending")));
  if (!e) throw new UserError("That request was already handled.");
  // Nobody decides their own request (REQ-010 #7). Only the request's employee is compared with the user's link.
  if (who.kind === "hr" && isOwnRecord(who.ctx.user, e.employeeId)) throw new UserError("You can't decide your own request. Another HR user or your manager will.");
  const features = await loadFeatures(db, tenantId);
  let emp: Employee;
  if (who.kind === "hr") {
    emp = await employeeInScope(db, who.ctx, e.employeeId);
  } else {
    const [row] = await db.select().from(employees).where(and(eq(employees.tenantId, tenantId), eq(employees.id, e.employeeId)));
    if (!row || !features.managers || row.managerId !== who.manager.id || row.id === who.manager.id || !who.manager.active) {
      throw new Forbidden("This request isn't waiting for you.");
    }
    emp = row;
  }
  const note = input.note.trim();
  if (!input.approve && note.length < 3) throw new UserError("Write why the request is rejected (at least 3 letters).");
  if (input.approve) {
    await assertEditable(db, tenantId, emp.unitId, e.fromDate, e.toDate);
    const [cat] = await db.select().from(categories).where(eq(categories.id, emp.categoryId));
    // A fix re-checks the day against the current punches, so a punch HR already added at that time refuses it (REQ-019 #8).
    await checkKind(db, emp, { kind: e.type, from: e.fromDate, to: e.toDate, leaveTypeId: e.leaveTypeId, today, punchAt: e.punchAt }, features, compOffTracked(features, cat), e.id);
  }
  // Who it was waiting for, so HR deciding for an absent manager shows in the history.
  const manager = await activeManagerOf(db, emp, features.managers);
  const actor: Actor = who.kind === "hr" ? who.ctx.actor : { kind: "employee", id: who.manager.id, name: who.manager.name };
  const [code] = e.leaveTypeId ? await db.select({ code: leaveTypes.code }).from(leaveTypes).where(eq(leaveTypes.id, e.leaveTypeId)) : [];
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(entries)
      .set({
        status: input.approve ? "approved" : "rejected",
        decidedBy: who.kind === "hr" ? who.ctx.user.id : null,
        decidedByEmployeeId: who.kind === "manager" ? who.manager.id : null,
        decidedAt: new Date(),
        decisionNote: note || null,
      })
      .where(eq(entries.id, e.id))
      .returning();
    // An approved missed-punch fix adds the punch in the same transaction as the decision (REQ-019 #8).
    let punchId: string | null = null;
    if (input.approve && e.type === "punch_fix" && e.punchAt) {
      const [p] = await tx
        .insert(punches)
        .values({
          tenantId,
          employeeId: emp.id,
          at: e.punchAt,
          source: "manual",
          note: `Missed punch fixed: ${e.note}`,
          createdBy: who.kind === "hr" ? who.ctx.user.id : null,
        })
        .returning({ id: punches.id });
      punchId = p.id;
    }
    await audit(tx, tenantId, actor, {
      action: `${e.type}.${input.approve ? "approve" : "reject"}`,
      entity: "entry",
      entityId: e.id,
      employeeId: emp.id,
      date: e.fromDate,
      details: {
        from: e.fromDate,
        to: e.toDate,
        leave: code?.code ?? null,
        by: who.kind,
        ...(who.kind === "hr" && manager ? { forManager: manager.name } : {}),
        ...(e.type === "punch_fix" && e.punchAt ? { time: hhmm(e.punchAt) } : {}),
        ...(punchId ? { punchId } : {}),
      },
      reason: note || null,
    });
    return updated;
  });
}

export interface PendingRequest {
  entry: Entry;
  employee: Pick<Employee, "id" | "name" | "code" | "designation" | "unitId" | "managerId">;
  leaveCode: string | null;
}

/** Requests waiting for this manager: pending requests of their direct reports. */
export async function pendingForManager(db: DbOrTx, manager: Employee): Promise<PendingRequest[]> {
  const rows = await db
    .select({
      entry: entries,
      id: employees.id,
      name: employees.name,
      code: employees.code,
      designation: employees.designation,
      unitId: employees.unitId,
      managerId: employees.managerId,
      leaveCode: leaveTypes.code,
    })
    .from(entries)
    .innerJoin(employees, eq(employees.id, entries.employeeId))
    .leftJoin(leaveTypes, eq(leaveTypes.id, entries.leaveTypeId))
    .where(and(eq(entries.tenantId, manager.tenantId), eq(entries.status, "pending"), eq(employees.managerId, manager.id), eq(employees.active, true)))
    .orderBy(asc(entries.createdAt));
  return rows.map((r) => ({
    entry: r.entry,
    employee: { id: r.id, name: r.name, code: r.code, designation: r.designation, unitId: r.unitId, managerId: r.managerId },
    leaveCode: r.leaveCode,
  }));
}

/** One line about a request: "PL · 2 days", "Regularise 12 Dec" … */
export function requestDates(e: Pick<Entry, "fromDate" | "toDate">): string {
  return e.toDate !== e.fromDate ? `${dateLabel(e.fromDate)} – ${dateLabel(e.toDate)}` : dateLabel(e.fromDate);
}

export interface EligibleDay {
  date: string;
  inAt: Date | null;
  outAt: Date | null;
  workedMin: number;
  shiftMinutes: number;
  /** Why it can't be picked (the week's limit is used up), else null */
  blocked: string | null;
}

/**
 * Days the employee can regularise, or claim a comp-off for, in the last REQUEST_DAYS_BACK days:
 * open months only, newest first, without days that already have a request.
 */
export async function eligibleDays(db: DbOrTx, emp: Employee, kind: "regularise" | "comp_off_claim", today: string, perWeek: number): Promise<EligibleDay[]> {
  const from = addDays(today, -REQUEST_DAYS_BACK);
  const sheet = await loadSheet(db, { tenantId: emp.tenantId, unitIds: [emp.unitId], from, to: today, today, employeeIds: [emp.id] });
  const row = sheet.cells.get(emp.id);
  const shift = sheet.shiftMinutes.get(emp.id) ?? 510;
  const months = [...new Set(sheet.dates.map(monthOf))];
  const open = new Set<string>();
  for (const m of months) if ((await monthState(db, emp.tenantId, emp.unitId, m)) === "open") open.add(m);
  const mine = await db
    .select({ type: entries.type, from: entries.fromDate, to: entries.toDate })
    .from(entries)
    .where(and(eq(entries.tenantId, emp.tenantId), eq(entries.employeeId, emp.id), inArray(entries.status, ["approved", "pending"]), gte(entries.toDate, addDays(from, -7))));
  // A missed-punch fix takes no day (REQ-019 #7).
  const taken = (d: string) =>
    mine.some((m) => m.type !== "punch_fix" && (kind === "comp_off_claim" ? m.type === "comp_off_claim" : m.type !== "comp_off_claim") && m.from <= d && m.to >= d);
  const weekUse = new Map<string, number>();
  for (const m of mine) if (m.type === "regularise") weekUse.set(weekOf(m.from).from, (weekUse.get(weekOf(m.from).from) ?? 0) + 1);
  const out: EligibleDay[] = [];
  for (const d of [...sheet.dates].reverse()) {
    const c = row?.get(d);
    if (!c || c.blank || !open.has(monthOf(d)) || taken(d)) continue;
    const problem = kind === "regularise" ? regulariseProblem(c, shift) : compOffClaimProblem(c);
    if (problem) continue;
    const used = weekUse.get(weekOf(d).from) ?? 0;
    out.push({
      date: d,
      inAt: c.inAt,
      outAt: c.outAt,
      workedMin: c.workedMin,
      shiftMinutes: shift,
      blocked: kind === "regularise" && used >= perWeek ? `This week's limit (${perWeek}) is used` : null,
    });
  }
  return out;
}

export interface PunchFixDay {
  date: string;
  /** The day's current non-voided punches, labelled In/Out by order (null = a double read) */
  punches: { time: string; label: "In" | "Out" | null }[];
  missingPunch: boolean;
  /** Why it can't be picked (the week's limit is used up), else null */
  blocked: string | null;
}

/**
 * Days the employee can ask a missed-punch fix for (REQ-019 #9), newest first: the last REQUEST_DAYS_BACK days, open
 * months, days `punchFixProblem` allows for some time (not blank, not Leave/Comp-Off/On-Duty, not regularised) and with
 * no leave, comp-off, on-duty or regularisation asked. One loadSheet, one month-state check per month, one entries
 * query and one punches query for the whole window.
 */
export async function punchFixDays(db: DbOrTx, emp: Employee, today: string, perWeek: number): Promise<PunchFixDay[]> {
  const from = addDays(today, -REQUEST_DAYS_BACK);
  const sheet = await loadSheet(db, { tenantId: emp.tenantId, unitIds: [emp.unitId], from, to: today, today, employeeIds: [emp.id] });
  const row = sheet.cells.get(emp.id);
  const open = new Set<string>();
  for (const m of [...new Set(sheet.dates.map(monthOf))]) if ((await monthState(db, emp.tenantId, emp.unitId, m)) === "open") open.add(m);
  const [mine, punchRows] = await Promise.all([
    db
      .select({ type: entries.type, from: entries.fromDate, to: entries.toDate })
      .from(entries)
      .where(and(eq(entries.tenantId, emp.tenantId), eq(entries.employeeId, emp.id), inArray(entries.status, ["approved", "pending"]), gte(entries.toDate, addDays(from, -7)))),
    db
      .select({ at: punches.at })
      .from(punches)
      .where(and(eq(punches.tenantId, emp.tenantId), eq(punches.employeeId, emp.id), isNull(punches.voidedAt), gte(punches.at, istStart(from)), lt(punches.at, istStart(addDays(today, 1)))))
      .orderBy(asc(punches.at)),
  ]);
  const byDay = new Map<string, Date[]>();
  for (const p of punchRows) {
    const d = istDate(p.at);
    const list = byDay.get(d);
    if (list) list.push(p.at);
    else byDay.set(d, [p.at]);
  }
  // assertNoOverlap refuses a fix on a day with leave, comp-off, on-duty or a regularisation asked.
  const blocksDay = (d: string) => mine.some((m) => m.type !== "comp_off_claim" && m.type !== "punch_fix" && m.from <= d && m.to >= d);
  const weekUse = new Map<string, number>();
  for (const m of mine) if (m.type === "punch_fix") weekUse.set(weekOf(m.from).from, (weekUse.get(weekOf(m.from).from) ?? 0) + 1);
  const out: PunchFixDay[] = [];
  for (const d of [...sheet.dates].reverse()) {
    const c = row?.get(d);
    if (!c || c.blank || !open.has(monthOf(d)) || blocksDay(d)) continue;
    if (c.status === "leave" || c.status === "comp_off" || c.status === "on_duty" || c.regularised) continue;
    const ats = byDay.get(d) ?? [];
    const labels = labelPunches(ats);
    const used = weekUse.get(weekOf(d).from) ?? 0;
    out.push({
      date: d,
      punches: ats.map((at, i) => ({ time: hhmm(at), label: labels[i] })),
      missingPunch: c.missingPunch,
      blocked: used >= perWeek ? `This week's limit (${perWeek}) is used` : null,
    });
  }
  return out;
}

export interface PunchFixFact {
  /** "In" or "Out": what the fixed punch becomes by position among the day's punches */
  add: "In" | "Out";
  time: string;
  /** The day's current non-voided punches, labelled */
  now: { time: string; label: "In" | "Out" | null }[];
}

/** For listing fixes (HR inbox, manager's team): the day's current punches of each, in one punches query (REQ-019 #10, #11). */
export async function punchFixFacts(
  db: DbOrTx,
  tenantId: string,
  rows: { id: string; employeeId: string; fromDate: string; punchAt: Date | null }[],
): Promise<Map<string, PunchFixFact>> {
  const out = new Map<string, PunchFixFact>();
  const fixes = rows.filter((r) => r.punchAt);
  if (!fixes.length) return out;
  const dates = fixes.map((r) => r.fromDate).sort();
  const list = await db
    .select({ employeeId: punches.employeeId, at: punches.at })
    .from(punches)
    .where(
      and(
        eq(punches.tenantId, tenantId),
        inArray(punches.employeeId, [...new Set(fixes.map((r) => r.employeeId))]),
        isNull(punches.voidedAt),
        gte(punches.at, istStart(dates[0])),
        lt(punches.at, istStart(addDays(dates[dates.length - 1], 1))),
      ),
    )
    .orderBy(asc(punches.at));
  const byKey = new Map<string, Date[]>();
  for (const p of list) {
    const k = `${p.employeeId}|${istDate(p.at)}`;
    const l = byKey.get(k);
    if (l) l.push(p.at);
    else byKey.set(k, [p.at]);
  }
  for (const r of fixes) {
    const ats = byKey.get(`${r.employeeId}|${r.fromDate}`) ?? [];
    const labels = labelPunches(ats);
    out.set(r.id, { add: punchFixLabel(r.punchAt!, ats), time: hhmm(r.punchAt), now: ats.map((at, i) => ({ time: hhmm(at), label: labels[i] })) });
  }
  return out;
}

/** "In 09:00 · Out 13:00", or "no punches" */
export function punchesLine(now: { time: string; label: "In" | "Out" | null }[]): string {
  return now.length ? now.map((p) => (p.label ? `${p.label} ${p.time}` : `(${p.time} double read)`)).join(" · ") : "no punches";
}
