// Requests from the phone: leave, comp-off (take a day / claim one), on-duty and regularisation.
//
// Who decides:
//   - the employee's reporting manager, when the managers switch is on and the employee has an active manager;
//   - else HR (Unit HR for its unit, HR Admin for all).
// HR is the super user: it can decide every request in its units, also one still waiting for a manager
// (the manager is away or not answering). The decision records who decided: the manager or the HR user.
import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db";
import { categories, employees, entries, leaveTypes, tenants, type Employee, type Entry, type EntryType } from "@/db/schema";
import { loadSheet } from "./attendance";
import { audit, type Actor } from "./audit";
import { compOffDays, compOffTracked, loadCompOff } from "./compoff";
import { loadFeatures, type Features } from "./features";
import { employeeInScope, type HrCtx } from "./hrctx";
import { checkLeaveFits } from "./leave";
import { assertEditable, monthState } from "./months";
import { assertNoOverlap } from "./ops-attendance";
import { activeManagerOf } from "./people";
import { compOffClaimProblem, ENTRY_LABEL, regulariseProblem } from "./rules";
import { Forbidden, UserError } from "./scope";
import { readSettings } from "./tenant-settings";
import { addDays, dateLabel, isDate, monthOf, weekOf } from "./time";

export type RequestKind = EntryType;
export const REQUEST_KINDS: RequestKind[] = ["leave", "comp_off", "comp_off_claim", "on_duty", "regularise"];
export const MAX_REQUEST_DAYS = 62;
/** How far back a request may go */
export const REQUEST_DAYS_BACK = 30;

export interface RequestRights {
  leave: boolean;
  comp_off: boolean;
  comp_off_claim: boolean;
  on_duty: boolean;
  regularise: boolean;
}

/** What an employee may ask for on the phone: the switch, and for leave and comp-off their category's leave flag. */
export function requestRights(f: Features, category: { leave: boolean } | undefined): RequestRights {
  const compOff = compOffTracked(f, category);
  return {
    leave: f["leave.requests"] && f.leave && !!category?.leave,
    comp_off: compOff,
    comp_off_claim: compOff,
    on_duty: f["employee-app.on-duty"],
    regularise: f["employee-app.regularise"],
  };
}

/** Any request kind is on: the phone shows the Requests tab, HR the Requests inbox. */
export function anyRequests(f: Features): boolean {
  return f["leave.requests"] || f["comp-off"] || f["employee-app.on-duty"] || f["employee-app.regularise"];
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
  today: string;
}

/** One day of the employee's sheet, with the shift length. */
async function dayOf(db: DbOrTx, emp: Employee, date: string, today: string) {
  const sheet = await loadSheet(db, { tenantId: emp.tenantId, unitIds: [emp.unitId], from: date, to: date, today, employeeIds: [emp.id] });
  return { cell: sheet.cells.get(emp.id)?.get(date), shift: sheet.shiftMinutes.get(emp.id) ?? 510 };
}

async function regularisedInWeek(db: DbOrTx, emp: Employee, date: string, skipEntryId?: string): Promise<number> {
  const w = weekOf(date);
  const rows = await db
    .select({ id: entries.id })
    .from(entries)
    .where(
      and(
        eq(entries.tenantId, emp.tenantId),
        eq(entries.employeeId, emp.id),
        eq(entries.type, "regularise"),
        inArray(entries.status, ["approved", "pending"]),
        gte(entries.fromDate, w.from),
        lte(entries.fromDate, w.to),
        ...(skipEntryId ? [ne(entries.id, skipEntryId)] : []),
      ),
    );
  return rows.length;
}

/** The type-specific checks, for a new request and again when it is approved. Returns the days it covers. */
async function checkKind(
  db: DbOrTx,
  emp: Employee,
  e: { kind: RequestKind; from: string; to: string; leaveTypeId?: string | null; today: string },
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
  }
}

/** An employee sends a request from the phone. It waits for their manager, or for HR. */
export async function submitRequest(db: Db, emp: Employee, input: SubmitInput): Promise<{ id: string; days: number; approver: string }> {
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
  const single = kind === "regularise" || kind === "comp_off_claim";
  const from = input.from;
  const to = single ? from : input.to || from;
  if (!isDate(from) || !isDate(to)) throw new UserError("Pick the date.");
  if (to < from) throw new UserError("The end date is before the start date.");
  if (addDays(from, MAX_REQUEST_DAYS - 1) < to) throw new UserError(`One request can cover at most ${MAX_REQUEST_DAYS} days.`);
  if (from < addDays(input.today, -REQUEST_DAYS_BACK)) throw new UserError(`For a date more than ${REQUEST_DAYS_BACK} days back, ask HR.`);
  if (single && from > input.today) throw new UserError(kind === "regularise" ? "You can regularise a day only once it has started." : "You can claim a comp-off only for a day already worked.");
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
  if (kind === "leave" && !input.leaveTypeId) throw new UserError("Choose the leave type.");
  const checked = await checkKind(db, emp, { kind, from, to, leaveTypeId: input.leaveTypeId, today: input.today }, features, rights.comp_off);
  const manager = await activeManagerOf(db, emp, features.managers);

  const id = await db.transaction(async (tx) => {
    const [e] = await tx
      .insert(entries)
      .values({ tenantId: emp.tenantId, employeeId: emp.id, type: kind, leaveTypeId: checked.leaveTypeId, fromDate: from, toDate: to, note, status: "pending", source: "employee" })
      .returning({ id: entries.id });
    await audit(tx, emp.tenantId, { kind: "employee", id: emp.id, name: emp.name }, {
      action: `${kind}.request`,
      entity: "entry",
      entityId: e.id,
      employeeId: emp.id,
      date: from,
      details: { from, to, days: checked.days, leave: checked.leaveCode, waitsFor: manager ? manager.name : "HR" },
      reason: note,
    });
    return e.id;
  });
  return { id, days: checked.days, approver: manager ? manager.name : "HR" };
}

/** The employee cancels their own request while it is waiting. */
export async function cancelRequest(db: Db, emp: Employee, entryId: string): Promise<EntryType> {
  return db.transaction(async (tx) => {
    const res = await tx
      .update(entries)
      .set({ status: "cancelled", decidedAt: new Date(), decisionNote: "Cancelled by the employee" })
      .where(and(eq(entries.tenantId, emp.tenantId), eq(entries.employeeId, emp.id), eq(entries.id, entryId), eq(entries.status, "pending")))
      .returning();
    if (!res.length) throw new UserError("That request is no longer waiting.");
    await audit(tx, emp.tenantId, { kind: "employee", id: emp.id, name: emp.name }, { action: `${res[0].type}.cancel`, entity: "entry", entityId: entryId, employeeId: emp.id, date: res[0].fromDate });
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
    await checkKind(db, emp, { kind: e.type, from: e.fromDate, to: e.toDate, leaveTypeId: e.leaveTypeId, today }, features, compOffTracked(features, cat), e.id);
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
  const taken = (d: string) => mine.some((m) => (kind === "comp_off_claim" ? m.type === "comp_off_claim" : m.type !== "comp_off_claim") && m.from <= d && m.to >= d);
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
