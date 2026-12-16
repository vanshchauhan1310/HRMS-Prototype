// Phone check-in / check-out for remote employees (req 6).
import { and, asc, eq, gte, isNull, lt } from "drizzle-orm";
import type { Db } from "@/db";
import { punches, units, type Employee } from "@/db/schema";
import { checkFence } from "./geo";
import { monthState } from "./months";
import { dedupePunches, DUPLICATE_WINDOW_MINUTES, nextPunchAt } from "./rules";
import { addDays, hhmm, istStart, monthOf, todayIst } from "./time";
import type { TodayPunch } from "./today";

export interface PhonePunchResult {
  ok: boolean;
  message: string;
  distanceM?: number;
}

/** Today's non-voided punches with their source, in time order: one indexed query (REQ-018). */
export async function todaysPunches(db: Db, emp: Employee, now = new Date()): Promise<TodayPunch[]> {
  const today = todayIst(now);
  return db
    .select({ at: punches.at, source: punches.source })
    .from(punches)
    .where(
      and(
        eq(punches.tenantId, emp.tenantId),
        eq(punches.employeeId, emp.id),
        isNull(punches.voidedAt),
        gte(punches.at, istStart(today)),
        lt(punches.at, istStart(addDays(today, 1))),
      ),
    )
    .orderBy(asc(punches.at));
}

export async function phonePunch(
  db: Db,
  emp: Employee,
  pos: { lat: number; lng: number; accuracy: number },
  now = new Date(),
  /** The phone app, or the HR web app for a linked HR user (REQ-020). The checks are the same. */
  source: "phone" | "web" = "phone",
): Promise<PhonePunchResult> {
  if (!emp.active) return { ok: false, message: "Your account is not active. Talk to HR." };
  if (!emp.phoneCheckin) return { ok: false, message: "Your attendance is taken by the face device at your unit, not by phone." };
  if (![pos.lat, pos.lng, pos.accuracy].every(Number.isFinite)) return { ok: false, message: "Your phone didn't give a location. Turn on location and try again." };
  const [unit] = await db.select().from(units).where(and(eq(units.tenantId, emp.tenantId), eq(units.id, emp.unitId)));
  if (!unit || unit.lat === null || unit.lng === null) return { ok: false, message: "Your site has no location set yet. Talk to HR." };
  const fence = checkFence({ lat: unit.lat, lng: unit.lng, radiusM: unit.radiusM }, pos);
  if (!fence.inside) {
    return {
      ok: false,
      distanceM: fence.distanceM,
      message: `You are ${fence.distanceM.toLocaleString("en-IN")} m from ${unit.name}. Check-in works within ${unit.radiusM} m of the site.`,
    };
  }
  if ((await monthState(db, emp.tenantId, emp.unitId, monthOf(todayIst(now)))) !== "open") {
    return { ok: false, message: "This month is closed for your unit. Talk to HR." };
  }
  const before = await todaysPunches(db, emp, now);
  // REQ-034: a punch this close to the last counted one would be a double read (not counted), so it isn't saved.
  const kept = dedupePunches(before.map((p) => p.at));
  const wait = nextPunchAt(kept, now);
  if (wait) {
    const was = kept.length % 2 === 1 ? "checked in" : "checked out";
    return {
      ok: false,
      message: `You ${was} at ${hhmm(kept[kept.length - 1])}. Punches within ${DUPLICATE_WINDOW_MINUTES} minutes count as one, so try again at ${hhmm(wait)}.`,
    };
  }
  await db.insert(punches).values({
    tenantId: emp.tenantId,
    employeeId: emp.id,
    at: now,
    source,
    lat: pos.lat,
    lng: pos.lng,
    accuracyM: pos.accuracy,
  });
  // In, Out, In, Out … by order (REQ-016): an even count so far means this one is a check-in.
  const what = kept.length % 2 === 0 ? "Checked in" : "Checked out";
  return { ok: true, distanceM: fence.distanceM, message: `${what} at ${hhmm(now)}.` };
}
