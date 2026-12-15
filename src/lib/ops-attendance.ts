// HR fixes to attendance. Each one checks the unit, the month state, and goes to the audit log.
import { and, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db";
import { categories, entries, punches, type Employee, type EntryType } from "@/db/schema";
import { audit } from "./audit";
import { compOffDays, compOffTracked, loadCompOff } from "./compoff";
import { loadFeatures } from "./features";
import { employeeInScope, type HrCtx } from "./hrctx";
import { checkLeaveFits, leaveTypesForEmployee } from "./leave";
import { assertEditable } from "./months";
import { ENTRY_LABEL, isDayEntryType } from "./rules";
import { UserError } from "./scope";
import { addDays, dateLabel, istAt, istDate, minutesToHhmm } from "./time";

const MAX_ENTRY_DAYS = 62;

function needReason(reason: string): string {
  const r = reason.trim();
  if (r.length < 3) throw new UserError("Write a short reason (at least 3 letters).");
  return r;
}

export async function addManualPunch(db: Db, ctx: HrCtx, input: { employeeId: string; date: string; minutes: number; reason: string }) {
  const reason = needReason(input.reason);
  const emp = await employeeInScope(db, ctx, input.employeeId);
  const at = istAt(input.date, input.minutes);
  if (at.getTime() > Date.now()) throw new UserError("A punch can't be in the future.");
  await assertEditable(db, ctx.tenantId, emp.unitId, input.date);
  await db.transaction(async (tx) => {
    const [p] = await tx
      .insert(punches)
      .values({ tenantId: ctx.tenantId, employeeId: emp.id, at, source: "manual", note: reason, createdBy: ctx.user.id })
      .returning({ id: punches.id });
    await audit(tx, ctx.tenantId, ctx.actor, {
      action: "punch.add",
      entity: "punch",
      entityId: p.id,
      employeeId: emp.id,
      date: input.date,
      details: { time: minutesToHhmm(input.minutes) },
      reason,
    });
  });
}

export async function voidPunch(db: Db, ctx: HrCtx, input: { punchId: string; reason: string }) {
  const reason = needReason(input.reason);
  const [p] = await db
    .select()
    .from(punches)
    .where(and(eq(punches.tenantId, ctx.tenantId), eq(punches.id, input.punchId), isNull(punches.voidedAt)));
  if (!p) throw new UserError("Punch not found, or already removed.");
  const emp = await employeeInScope(db, ctx, p.employeeId);
  const date = istDate(p.at);
  await assertEditable(db, ctx.tenantId, emp.unitId, date);
  await db.transaction(async (tx) => {
    await tx
      .update(punches)
      .set({ voidedAt: new Date(), voidedBy: ctx.user.id, voidReason: reason })
      .where(eq(punches.id, p.id));
    await audit(tx, ctx.tenantId, ctx.actor, {
      action: "punch.remove",
      entity: "punch",
      entityId: p.id,
      employeeId: emp.id,
      date,
      details: { source: p.source, time: minutesToHhmm(Math.round((p.at.getTime() - istAt(date, 0).getTime()) / 60000)) },
      reason,
    });
  });
}

export async function addEntry(
  db: Db,
  ctx: HrCtx,
  input: { employeeId: string; type: EntryType; leaveTypeId?: string | null; from: string; to: string; note: string },
) {
  if (!isDayEntryType(input.type)) throw new UserError("Choose Leave, Comp-Off or On-Duty.");
  if (input.to < input.from) throw new UserError("The end date is before the start date.");
  if (addDays(input.from, MAX_ENTRY_DAYS - 1) < input.to) throw new UserError(`One entry can cover at most ${MAX_ENTRY_DAYS} days.`);
  const emp = await employeeInScope(db, ctx, input.employeeId);
  await assertEditable(db, ctx.tenantId, emp.unitId, input.from, input.to);
  await assertNoOverlap(db, ctx.tenantId, emp, input.from, input.to);
  const features = await loadFeatures(db, ctx.tenantId);
  if (input.type === "comp_off") {
    // With the comp-off switch, a comp-off day uses the balance (claims approved for off days worked).
    const [cat] = await db.select().from(categories).where(eq(categories.id, emp.categoryId));
    if (compOffTracked(features, cat)) {
      const days = await compOffDays(db, emp, input.from, input.to);
      const available = (await loadCompOff(db, ctx.tenantId, [emp], features)).get(emp.id)?.available ?? 0;
      if (days > available) throw new UserError(`Comp-off: ${days} day${days === 1 ? "" : "s"} asked, ${Math.max(available, 0)} available for ${emp.name}. Approve a comp-off claim first.`);
    }
  }
  let leaveTypeId: string | null = null;
  let leaveCode: string | null = null;
  if (input.type === "leave" && features.leave) {
    if (input.leaveTypeId) {
      const fit = await checkLeaveFits(db, ctx.tenantId, emp, { leaveTypeId: input.leaveTypeId, from: input.from, to: input.to, today: ctx.today });
      leaveTypeId = fit.type.id;
      leaveCode = fit.type.code;
    } else if ((await leaveTypesForEmployee(db, ctx.tenantId, emp)).length) {
      // Plain "Leave" is only for categories that have no leave types (e.g. Contractual).
      throw new UserError("Choose the leave type (PL, CL, SL …).");
    }
  }
  await db.transaction(async (tx) => {
    const [e] = await tx
      .insert(entries)
      .values({
        tenantId: ctx.tenantId,
        employeeId: emp.id,
        type: input.type,
        leaveTypeId,
        fromDate: input.from,
        toDate: input.to,
        note: input.note.trim(),
        status: "approved",
        source: "hr",
        createdBy: ctx.user.id,
        decidedBy: ctx.user.id,
        decidedAt: new Date(),
      })
      .returning({ id: entries.id });
    await audit(tx, ctx.tenantId, ctx.actor, {
      action: "entry.add",
      entity: "entry",
      entityId: e.id,
      employeeId: emp.id,
      date: input.from,
      details: { type: input.type, leave: leaveCode, from: input.from, to: input.to, note: input.note.trim() },
    });
  });
}

/** No two day entries (leave, comp-off, on-duty, regularisation) on the same day. A comp-off claim is not a day entry. */
export async function assertNoOverlap(db: DbOrTx, tenantId: string, emp: Employee, from: string, to: string) {
  const overlap = await db
    .select({ id: entries.id, fromDate: entries.fromDate, toDate: entries.toDate, type: entries.type, status: entries.status })
    .from(entries)
    .where(
      and(
        eq(entries.tenantId, tenantId),
        eq(entries.employeeId, emp.id),
        ne(entries.type, "comp_off_claim"),
        inArray(entries.status, ["approved", "pending"]),
        lte(entries.fromDate, to),
        gte(entries.toDate, from),
      ),
    );
  if (overlap.length) {
    const o = overlap[0];
    const what = `${ENTRY_LABEL[o.type]}${o.status === "pending" ? " (waiting for approval)" : ""}`;
    const when = o.fromDate === o.toDate ? `on ${dateLabel(o.fromDate)}` : `from ${dateLabel(o.fromDate)} to ${dateLabel(o.toDate)}`;
    throw new UserError(`${emp.name} already has ${what} ${when}.`);
  }
}

/** HR removes an entry. It is kept as cancelled, with the reason. */
export async function deleteEntry(db: Db, ctx: HrCtx, input: { entryId: string; reason: string }) {
  const reason = needReason(input.reason);
  const [e] = await db.select().from(entries).where(and(eq(entries.tenantId, ctx.tenantId), eq(entries.id, input.entryId), eq(entries.status, "approved")));
  if (!e) throw new UserError("Entry not found.");
  const emp = await employeeInScope(db, ctx, e.employeeId);
  await assertEditable(db, ctx.tenantId, emp.unitId, e.fromDate, e.toDate);
  await db.transaction(async (tx) => {
    await tx.update(entries).set({ status: "cancelled", decidedBy: ctx.user.id, decidedAt: new Date(), decisionNote: reason }).where(eq(entries.id, e.id));
    await audit(tx, ctx.tenantId, ctx.actor, {
      action: "entry.remove",
      entity: "entry",
      entityId: e.id,
      employeeId: emp.id,
      date: e.fromDate,
      details: { type: e.type, from: e.fromDate, to: e.toDate },
      reason,
    });
  });
}
