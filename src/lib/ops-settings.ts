// Settings: units, shifts, holidays and HR users. HR Admin only.
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { employees, holidays, shifts, units, users } from "@/db/schema";
import { audit } from "./audit";
import type { HrCtx } from "./hrctx";
import { firstError } from "./ops-employees";
import { optionalMobile, sameMobile } from "./otp";
import { assertAdmin, UserError } from "./scope";
import { isDate, parseHhmm } from "./time";

const unitInput = z.object({
  code: z.string().trim().min(1, "Code is required").max(12).regex(/^[A-Za-z0-9-]+$/, "Code: letters, digits and - only"),
  name: z.string().trim().min(2, "Name is required").max(60),
  location: z.string().trim().max(100),
  kind: z.enum(["factory", "remote"]),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  radiusM: z.number().int().min(20, "Radius: at least 20 m").max(5000, "Radius: at most 5000 m"),
  weeklyOff: z.number().int().min(0).max(6),
});

export async function saveUnit(db: Db, ctx: HrCtx, id: string | null, raw: unknown): Promise<string> {
  assertAdmin(ctx.user);
  const p = unitInput.safeParse(raw);
  if (!p.success) throw new UserError(firstError(p.error));
  const v = p.data;
  if ((v.lat === null) !== (v.lng === null)) throw new UserError("Give both latitude and longitude, or neither.");
  const [clash] = await db.select({ id: units.id }).from(units).where(and(eq(units.tenantId, ctx.tenantId), eq(units.code, v.code)));
  if (clash && clash.id !== id) throw new UserError(`Unit code ${v.code} is already used.`);
  return db.transaction(async (tx) => {
    let unitId = id;
    if (id) {
      const res = await tx.update(units).set(v).where(and(eq(units.tenantId, ctx.tenantId), eq(units.id, id))).returning({ id: units.id });
      if (!res.length) throw new UserError("Unit not found.");
    } else {
      const [row] = await tx.insert(units).values({ tenantId: ctx.tenantId, ...v }).returning({ id: units.id });
      unitId = row.id;
      await tx.insert(shifts).values({ tenantId: ctx.tenantId, unitId: row.id, name: "General", startMin: 540, endMin: 1050 });
    }
    await audit(tx, ctx.tenantId, ctx.actor, { action: id ? "unit.edit" : "unit.add", entity: "unit", entityId: unitId, details: v });
    return unitId!;
  });
}

export async function saveShift(db: Db, ctx: HrCtx, id: string, raw: { name: string; start: string; end: string }) {
  assertAdmin(ctx.user);
  const start = parseHhmm(raw.start);
  const end = parseHhmm(raw.end);
  if (start === null || end === null) throw new UserError("Shift times must be HH:MM.");
  if (start === end) throw new UserError("Shift start and end can't be the same.");
  if (end < start) throw new UserError("Night shifts (past midnight) aren't supported yet.");
  const name = raw.name.trim() || "General";
  await db.transaction(async (tx) => {
    const res = await tx
      .update(shifts)
      .set({ name, startMin: start, endMin: end })
      .where(and(eq(shifts.tenantId, ctx.tenantId), eq(shifts.id, id)))
      .returning({ id: shifts.id });
    if (!res.length) throw new UserError("Shift not found.");
    await audit(tx, ctx.tenantId, ctx.actor, { action: "shift.edit", entity: "shift", entityId: id, details: { name, start: raw.start, end: raw.end } });
  });
}

export async function addHoliday(db: Db, ctx: HrCtx, raw: { unitId: string | null; date: string; name: string }) {
  assertAdmin(ctx.user);
  if (!isDate(raw.date)) throw new UserError("Pick a date.");
  const name = raw.name.trim();
  if (name.length < 2) throw new UserError("Give the holiday a name.");
  if (raw.unitId) {
    const [u] = await db.select({ id: units.id }).from(units).where(and(eq(units.tenantId, ctx.tenantId), eq(units.id, raw.unitId)));
    if (!u) throw new UserError("Unit not found.");
  }
  await db.transaction(async (tx) => {
    const [h] = await tx.insert(holidays).values({ tenantId: ctx.tenantId, unitId: raw.unitId, date: raw.date, name }).returning({ id: holidays.id });
    await audit(tx, ctx.tenantId, ctx.actor, { action: "holiday.add", entity: "holiday", entityId: h.id, date: raw.date, details: { name, unitId: raw.unitId } });
  });
}

export async function deleteHoliday(db: Db, ctx: HrCtx, id: string) {
  assertAdmin(ctx.user);
  await db.transaction(async (tx) => {
    const res = await tx.delete(holidays).where(and(eq(holidays.tenantId, ctx.tenantId), eq(holidays.id, id))).returning();
    if (!res.length) throw new UserError("Holiday not found.");
    await audit(tx, ctx.tenantId, ctx.actor, { action: "holiday.remove", entity: "holiday", entityId: id, date: res[0].date, details: { name: res[0].name } });
  });
}

export const userInput = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  /** Optional, for SMS sign-in codes; stored normalised (REQ-002) */
  mobile: z
    .string()
    .default("")
    .transform((v, c) => {
      const m = optionalMobile(v);
      if (m === null) {
        c.addIssue({ code: "custom", message: "Mobile: enter a 10-digit number, or +country code and number" });
        return z.NEVER;
      }
      return m;
    }),
  name: z.string().trim().min(2, "Name is required").max(80),
  role: z.enum(["hr_admin", "unit_hr"]),
  unitId: z.string().uuid().nullable(),
  active: z.boolean(),
  /** Optional link to the user's own employee record, by Employee ID (REQ-010); blank removes the link */
  employeeCode: z.string().trim().max(20, "Employee ID is too long").default(""),
});

export async function saveUser(db: Db, ctx: HrCtx, id: string | null, raw: unknown): Promise<string> {
  assertAdmin(ctx.user);
  const p = userInput.safeParse(raw);
  if (!p.success) throw new UserError(firstError(p.error));
  const { employeeCode, ...rest } = p.data;
  const base = { ...rest, unitId: rest.role === "unit_hr" ? rest.unitId : null };
  if (base.role === "unit_hr" && !base.unitId) throw new UserError("A Unit HR needs a unit.");
  // The linked employee: an active employee of this tenant, in any unit, not linked to another HR user.
  let employeeId: string | null = null;
  if (employeeCode) {
    const [emp] = await db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.code, employeeCode), eq(employees.active, true)));
    if (!emp) throw new UserError(`No active employee with ID ${employeeCode}.`);
    const [other] = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.tenantId, ctx.tenantId), eq(users.employeeId, emp.id)));
    if (other && other.id !== id) throw new UserError(`${employeeCode} is already linked to ${other.name}.`);
    employeeId = emp.id;
  }
  const v = { ...base, employeeId };
  if (v.unitId) {
    const [u] = await db.select({ id: units.id }).from(units).where(and(eq(units.tenantId, ctx.tenantId), eq(units.id, v.unitId)));
    if (!u) throw new UserError("Unit not found.");
  }
  if (id === ctx.user.id && (v.role !== "hr_admin" || !v.active)) throw new UserError("You can't remove your own HR Admin access.");
  const [clash] = await db.select({ id: users.id }).from(users).where(and(eq(users.tenantId, ctx.tenantId), eq(users.email, v.email)));
  if (clash && clash.id !== id) throw new UserError(`${v.email} already has an account.`);
  if (v.mobile) {
    const others = await db
      .select({ id: users.id, name: users.name, mobile: users.mobile })
      .from(users)
      .where(and(eq(users.tenantId, ctx.tenantId), eq(users.active, true), ne(users.mobile, "")));
    const taken = sameMobile(others, v.mobile).find((u) => u.id !== id);
    if (taken) throw new UserError(`Mobile ${v.mobile} is already used by ${taken.name}. Each HR user needs their own.`);
  }
  return db.transaction(async (tx) => {
    let userId = id;
    if (id) {
      const res = await tx.update(users).set(v).where(and(eq(users.tenantId, ctx.tenantId), eq(users.id, id))).returning({ id: users.id });
      if (!res.length) throw new UserError("User not found.");
    } else {
      const [row] = await tx.insert(users).values({ tenantId: ctx.tenantId, ...v }).returning({ id: users.id });
      userId = row.id;
    }
    await audit(tx, ctx.tenantId, ctx.actor, { action: id ? "user.edit" : "user.add", entity: "user", entityId: userId, details: { ...v, employeeCode: employeeCode || null } });
    return userId!;
  });
}
