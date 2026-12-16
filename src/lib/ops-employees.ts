import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db, DbOrTx } from "@/db";
import { categories, employees, shifts } from "@/db/schema";
import { audit } from "./audit";
import { employeeInScope, type HrCtx } from "./hrctx";
import { mobileClashes, mobileClashMessage, type MobileOwner } from "./otp";
import { assertManager, wouldCycle } from "./people";
import { assertUnit, UserError } from "./scope";
import { isDate } from "./time";

export const employeeInput = z.object({
  code: z
    .string()
    .trim()
    .min(1, "Employee ID is required")
    .max(20, "Employee ID is too long")
    .regex(/^[A-Za-z0-9_\-/]+$/, "Employee ID: letters, digits, - _ / only"),
  name: z.string().trim().min(2, "Name is required").max(100),
  department: z.string().trim().max(60),
  designation: z.string().trim().max(60),
  unitId: z.string().uuid("Choose a unit"),
  shiftId: z.string().uuid().nullable(),
  mobile: z
    .string()
    .trim()
    .regex(/^(\+?\d{10,13})?$/, "Mobile: 10–13 digits"),
  categoryId: z.string().uuid("Choose a category"),
  joiningDate: z
    .string()
    .nullable()
    .refine((v) => v === null || isDate(v), "Joining date must be YYYY-MM-DD"),
  active: z.boolean(),
  phoneCheckin: z.boolean(),
});
export type EmployeeInput = z.infer<typeof employeeInput>;

/** The form adds the reporting manager. Left out (undefined) = keep it as it is, e.g. with the managers switch off. */
export const employeeFormInput = employeeInput.extend({ managerId: z.string().uuid("Choose the reporting manager from the list").nullable().optional() });

export function firstError(e: z.ZodError): string {
  const i = e.issues[0];
  return i ? i.message : "Check the form.";
}

async function assertCategory(db: DbOrTx, tenantId: string, categoryIds: string[]) {
  const rows = await db.select({ id: categories.id }).from(categories).where(eq(categories.tenantId, tenantId));
  const known = new Set(rows.map((r) => r.id));
  if (categoryIds.some((c) => !known.has(c))) throw new UserError("Unknown category.");
}

/** Every employee of the tenant with a mobile, for the duplicate-mobile check (REQ-003 #7). */
async function mobileOwners(db: DbOrTx, tenantId: string): Promise<(MobileOwner & { id: string })[]> {
  return db
    .select({ id: employees.id, code: employees.code, mobile: employees.mobile, active: employees.active })
    .from(employees)
    .where(and(eq(employees.tenantId, tenantId), ne(employees.mobile, "")));
}

async function resolveShift(db: DbOrTx, tenantId: string, unitId: string, shiftId: string | null): Promise<string | null> {
  const unitShifts = await db.select().from(shifts).where(and(eq(shifts.tenantId, tenantId), eq(shifts.unitId, unitId)));
  if (shiftId) {
    if (!unitShifts.some((s) => s.id === shiftId)) throw new UserError("That shift belongs to another unit.");
    return shiftId;
  }
  return unitShifts[0]?.id ?? null;
}

/** Create (id = null) or update an employee. Returns the id. */
export async function saveEmployee(db: Db, ctx: HrCtx, id: string | null, raw: unknown): Promise<string> {
  const parsed = employeeFormInput.safeParse(raw);
  if (!parsed.success) throw new UserError(firstError(parsed.error));
  const { managerId, ...base } = parsed.data;
  const input = managerId === undefined ? base : { ...base, managerId };
  if (managerId !== undefined) await assertManager(db, ctx.tenantId, id, managerId);
  assertUnit(ctx.allowed, input.unitId);
  await assertCategory(db, ctx.tenantId, [input.categoryId]);
  const before = id ? await employeeInScope(db, ctx, id) : null;
  const shiftId = await resolveShift(db, ctx.tenantId, input.unitId, before && before.unitId !== input.unitId ? null : input.shiftId);

  const [clash] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.code, input.code)));
  if (clash && clash.id !== id) throw new UserError(`Employee ID ${input.code} is already used.`);

  // Employees sign in on the phone by mobile, so two active employees can't share one (REQ-003 #7).
  if (input.active && input.mobile) {
    const others = (await mobileOwners(db, ctx.tenantId)).filter((e) => e.id !== id);
    const msg = mobileClashMessage(mobileClashes([...others, { code: input.code, mobile: input.mobile, active: true }], [input.code]));
    if (msg) throw new UserError(msg);
  }

  const values = { ...input, shiftId, updatedAt: new Date() };
  return db.transaction(async (tx) => {
    if (before) {
      await tx.update(employees).set(values).where(eq(employees.id, before.id));
      const changed: Record<string, unknown> = {};
      for (const k of Object.keys(input) as (keyof typeof input & keyof typeof before)[]) {
        if (before[k] !== values[k as keyof typeof values]) changed[k] = { from: before[k], to: values[k as keyof typeof values] };
      }
      if (before.shiftId !== shiftId) changed.shiftId = { from: before.shiftId, to: shiftId };
      await audit(tx, ctx.tenantId, ctx.actor, { action: "employee.edit", entity: "employee", entityId: before.id, employeeId: before.id, details: changed });
      return before.id;
    }
    const [row] = await tx
      .insert(employees)
      .values({ tenantId: ctx.tenantId, ...values })
      .returning({ id: employees.id });
    await audit(tx, ctx.tenantId, ctx.actor, { action: "employee.add", entity: "employee", entityId: row.id, employeeId: row.id, details: { code: input.code } });
    return row.id;
  });
}

/**
 * All-or-nothing import. Rows are already validated by the Excel reader. Existing IDs are updated.
 * managers (only when the file has the "Reporting manager ID" column): Employee ID → manager's Employee ID, or "" for none.
 */
export async function importEmployees(db: Db, ctx: HrCtx, rows: EmployeeInput[], managers?: Map<string, string>): Promise<{ added: number; updated: number }> {
  if (rows.length === 0) throw new UserError("The file has no employee rows.");
  for (const r of rows) assertUnit(ctx.allowed, r.unitId);
  await assertCategory(db, ctx.tenantId, [...new Set(rows.map((r) => r.categoryId))]);
  const codes = rows.map((r) => r.code);
  if (new Set(codes).size !== codes.length) throw new UserError("The same Employee ID appears twice in the file.");
  const existing = await db
    .select()
    .from(employees)
    .where(and(eq(employees.tenantId, ctx.tenantId), inArray(employees.code, codes)));
  for (const e of existing) assertUnit(ctx.allowed, e.unitId);
  const byCode = new Map(existing.map((e) => [e.code, e]));
  // The tenant as it will be after the import: no two active employees may share a mobile (REQ-003 #7).
  const inFile = new Set(codes);
  const after = [...(await mobileOwners(db, ctx.tenantId)).filter((e) => !inFile.has(e.code)), ...rows.map((r) => ({ code: r.code, mobile: r.mobile, active: r.active }))];
  const clash = mobileClashMessage(mobileClashes(after, codes));
  if (clash) throw new UserError(`Nothing imported. ${clash}`);
  const unitShifts = await db.select().from(shifts).where(eq(shifts.tenantId, ctx.tenantId));
  const firstShift = new Map<string, string>();
  for (const s of unitShifts) if (!firstShift.has(s.unitId)) firstShift.set(s.unitId, s.id);

  let added = 0;
  let updated = 0;
  await db.transaction(async (tx) => {
    for (const r of rows) {
      const old = byCode.get(r.code);
      const shiftId = old && old.unitId === r.unitId && old.shiftId ? old.shiftId : (firstShift.get(r.unitId) ?? null);
      if (old) {
        await tx.update(employees).set({ ...r, shiftId, updatedAt: new Date() }).where(eq(employees.id, old.id));
        updated++;
      } else {
        await tx.insert(employees).values({ tenantId: ctx.tenantId, ...r, shiftId });
        added++;
      }
    }
    if (managers?.size) {
      // Managers can be anywhere in the company, or new in this same file: resolve after every row is in.
      const all = await tx.select({ id: employees.id, code: employees.code, managerId: employees.managerId, active: employees.active }).from(employees).where(eq(employees.tenantId, ctx.tenantId));
      const byCode = new Map(all.map((e) => [e.code.toLowerCase(), e]));
      const managerOf = new Map(all.map((e) => [e.id, e.managerId]));
      for (const [code, mCode] of managers) {
        const emp = byCode.get(code.toLowerCase())!;
        const m = mCode ? byCode.get(mCode.toLowerCase()) : null;
        if (mCode && !m) throw new UserError(`Nothing imported. ${code}: reporting manager ${mCode} is not an employee.`);
        if (m && m.id === emp.id) throw new UserError(`Nothing imported. ${code} can't report to themselves.`);
        if (m && !m.active) throw new UserError(`Nothing imported. ${code}: reporting manager ${mCode} is not active.`);
        managerOf.set(emp.id, m?.id ?? null);
      }
      for (const [code] of managers) {
        const emp = byCode.get(code.toLowerCase())!;
        if (wouldCycle(managerOf, emp.id, managerOf.get(emp.id) ?? null)) throw new UserError(`Nothing imported. ${code}: the reporting managers make a loop.`);
      }
      for (const [code] of managers) {
        const emp = byCode.get(code.toLowerCase())!;
        const next = managerOf.get(emp.id) ?? null;
        if (next !== emp.managerId) await tx.update(employees).set({ managerId: next, updatedAt: new Date() }).where(eq(employees.id, emp.id));
      }
    }
    await audit(tx, ctx.tenantId, ctx.actor, { action: "employee.import", entity: "employee", details: { added, updated } });
  });
  return { added, updated };
}
