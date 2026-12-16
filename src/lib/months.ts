// Month verification: Unit HR verifies, HR Admin locks. Locked months can't be edited.
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db";
import { attendanceDays, monthLocks, type MonthLock } from "@/db/schema";
import { loadSheet } from "./attendance";
import { audit, type Actor } from "./audit";
import { UserError } from "./scope";
import { monthDays, monthLabel, monthOf, shiftMonth } from "./time";

export type MonthState = "open" | "verified" | "locked";

export async function getMonthLock(db: DbOrTx, tenantId: string, unitId: string, month: string): Promise<MonthLock | null> {
  const [row] = await db
    .select()
    .from(monthLocks)
    .where(and(eq(monthLocks.tenantId, tenantId), eq(monthLocks.unitId, unitId), eq(monthLocks.month, month)));
  return row ?? null;
}

export async function monthState(db: DbOrTx, tenantId: string, unitId: string, month: string): Promise<MonthState> {
  return (await getMonthLock(db, tenantId, unitId, month))?.status ?? "open";
}

/** Throws unless every month from `from` to `to` is open for the unit. */
export async function assertEditable(db: DbOrTx, tenantId: string, unitId: string, from: string, to: string = from): Promise<void> {
  for (let m = monthOf(from); m <= monthOf(to); m = shiftMonth(m, 1)) {
    const state = await monthState(db, tenantId, unitId, m);
    if (state !== "open") {
      throw new UserError(`${monthLabel(m)} is ${state} for this unit. An HR Admin must reopen it before any change.`);
    }
  }
}

interface MonthArgs {
  tenantId: string;
  unitId: string;
  month: string;
  actor: Actor;
  today: string;
}

export async function verifyMonth(db: Db, a: MonthArgs): Promise<void> {
  if (!(monthOf(a.today) > a.month)) throw new UserError("A month can be verified only after it has ended.");
  await db.transaction(async (tx) => {
    const lock = await getMonthLock(tx, a.tenantId, a.unitId, a.month);
    if (lock && lock.status !== "open") throw new UserError(`${monthLabel(a.month)} is already ${lock.status}.`);
    const days = monthDays(a.month);
    const sheet = await loadSheet(tx, { tenantId: a.tenantId, unitIds: [a.unitId], from: days[0], to: days[days.length - 1], today: a.today });
    const missing = countMissing(sheet.cells);
    if (missing > 0) throw new UserError(`${missing} missing punch${missing === 1 ? "" : "es"} left in ${monthLabel(a.month)}. Fix them first.`);
    const now = new Date();
    await tx
      .insert(monthLocks)
      .values({ tenantId: a.tenantId, unitId: a.unitId, month: a.month, status: "verified", verifiedBy: a.actor.id, verifiedAt: now })
      .onConflictDoUpdate({
        target: [monthLocks.tenantId, monthLocks.unitId, monthLocks.month],
        set: { status: "verified", verifiedBy: a.actor.id, verifiedAt: now },
      });
    await audit(tx, a.tenantId, a.actor, { action: "month.verify", entity: "month", entityId: `${a.unitId}|${a.month}`, details: { unitId: a.unitId, month: a.month } });
  });
}

function countMissing(cells: Map<string, Map<string, { missingPunch: boolean }>>): number {
  let missing = 0;
  for (const row of cells.values()) for (const c of row.values()) if (c.missingPunch) missing++;
  return missing;
}

export async function lockMonth(db: Db, a: MonthArgs): Promise<number> {
  return db.transaction(async (tx) => {
    const lock = await getMonthLock(tx, a.tenantId, a.unitId, a.month);
    if (!lock || lock.status !== "verified") throw new UserError("Only a verified month can be locked.");
    const days = monthDays(a.month);
    const from = days[0];
    const to = days[days.length - 1];
    const sheet = await loadSheet(tx, { tenantId: a.tenantId, unitIds: [a.unitId], from, to, today: a.today });
    // A month verified before pairs (REQ-016) may now have odd-count days: re-check, as verifyMonth does.
    const missing = countMissing(sheet.cells);
    if (missing > 0) {
      throw new UserError(`${missing} missing punch${missing === 1 ? "" : "es"} left in ${monthLabel(a.month)}. Fix them first. Reopen the month to fix them.`);
    }
    await deleteSnapshot(tx, a.tenantId, a.unitId, from, to);
    const rows: (typeof attendanceDays.$inferInsert)[] = [];
    for (const [employeeId, row] of sheet.cells) {
      for (const c of row.values()) {
        if (c.blank) continue;
        rows.push({
          tenantId: a.tenantId,
          employeeId,
          date: c.date,
          unitId: a.unitId,
          status: c.status,
          leaveCode: c.leaveCode,
          inAt: c.inAt,
          outAt: c.outAt,
          workedMin: c.workedMin,
          otMin: c.otMin,
          missingPunch: c.missingPunch,
          regularised: c.regularised,
          offReason: c.offReason,
          lateMin: c.lateMin,
          earlyMin: c.earlyMin,
        });
      }
    }
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(attendanceDays).values(rows.slice(i, i + 1000));
    await tx
      .update(monthLocks)
      .set({ status: "locked", lockedBy: a.actor.id, lockedAt: new Date() })
      .where(eq(monthLocks.id, lock.id));
    await audit(tx, a.tenantId, a.actor, {
      action: "month.lock",
      entity: "month",
      entityId: `${a.unitId}|${a.month}`,
      details: { unitId: a.unitId, month: a.month, days: rows.length },
    });
    return rows.length;
  });
}

export async function reopenMonth(db: Db, a: MonthArgs & { reason: string }): Promise<void> {
  if (a.reason.trim().length < 3) throw new UserError("Give a reason for reopening.");
  await db.transaction(async (tx) => {
    const lock = await getMonthLock(tx, a.tenantId, a.unitId, a.month);
    if (!lock || lock.status === "open") throw new UserError(`${monthLabel(a.month)} is already open.`);
    const days = monthDays(a.month);
    await deleteSnapshot(tx, a.tenantId, a.unitId, days[0], days[days.length - 1]);
    await tx
      .update(monthLocks)
      .set({ status: "open", verifiedBy: null, verifiedAt: null, lockedBy: null, lockedAt: null })
      .where(eq(monthLocks.id, lock.id));
    await audit(tx, a.tenantId, a.actor, {
      action: "month.reopen",
      entity: "month",
      entityId: `${a.unitId}|${a.month}`,
      details: { unitId: a.unitId, month: a.month, was: lock.status },
      reason: a.reason.trim(),
    });
  });
}

async function deleteSnapshot(tx: DbOrTx, tenantId: string, unitId: string, from: string, to: string): Promise<void> {
  await tx
    .delete(attendanceDays)
    .where(
      and(
        eq(attendanceDays.tenantId, tenantId),
        eq(attendanceDays.unitId, unitId),
        gte(attendanceDays.date, from),
        lte(attendanceDays.date, to),
      ),
    );
}

/** Month states for several units */
export async function monthStates(db: DbOrTx, tenantId: string, unitIds: string[], month: string): Promise<Map<string, MonthLock>> {
  if (unitIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(monthLocks)
    .where(and(eq(monthLocks.tenantId, tenantId), inArray(monthLocks.unitId, unitIds), eq(monthLocks.month, month)));
  return new Map(rows.map((r) => [r.unitId, r]));
}
