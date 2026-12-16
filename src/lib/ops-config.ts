// Tenant configuration, HR Admin only: categories, leave types, document types, rules, devices, the
// switches a tenant may set itself, and leave openings. Every change is audited.
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { categories, devices, documentTypes, employees, leaveOpenings, leaveTypes, tenants, units } from "@/db/schema";
import { audit } from "./audit";
import { loadFeatures } from "./features";
import { employeeInScope, type HrCtx } from "./hrctx";
import { firstError } from "./ops-employees";
import { assertAdmin, assertNotOwnRecord, OWN_CHANGE, UserError } from "./scope";
import { readSettings, tenantSettingsSchema } from "./tenant-settings";

// ── Categories ──────────────────────────────────────────────────────

const categoryInput = z.object({
  code: z.string().trim().toLowerCase().min(1, "Code is required").max(20).regex(/^[a-z0-9-]+$/, "Code: letters, digits and - only"),
  name: z.string().trim().min(2, "Name is required").max(40),
  earnsOt: z.boolean(),
  payslips: z.boolean(),
  documents: z.boolean(),
  leave: z.boolean(),
});

export async function saveCategory(db: Db, ctx: HrCtx, id: string | null, raw: unknown) {
  assertAdmin(ctx.user);
  const p = categoryInput.safeParse(raw);
  if (!p.success) throw new UserError(firstError(p.error));
  const v = p.data;
  const [clash] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.tenantId, ctx.tenantId), eq(categories.code, v.code)));
  if (clash && clash.id !== id) throw new UserError(`Category code ${v.code} is already used.`);
  await db.transaction(async (tx) => {
    let catId = id;
    if (id) {
      const res = await tx.update(categories).set(v).where(and(eq(categories.tenantId, ctx.tenantId), eq(categories.id, id))).returning({ id: categories.id });
      if (!res.length) throw new UserError("Category not found.");
    } else {
      const [row] = await tx.insert(categories).values({ tenantId: ctx.tenantId, ...v, sort: 50 }).returning({ id: categories.id });
      catId = row.id;
    }
    await audit(tx, ctx.tenantId, ctx.actor, { action: id ? "category.edit" : "category.add", entity: "category", entityId: catId, details: v });
  });
}

export async function deleteCategory(db: Db, ctx: HrCtx, id: string) {
  assertAdmin(ctx.user);
  const [used] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.categoryId, id))).limit(1);
  if (used) throw new UserError("Employees are in this category. Move them to another category first.");
  await db.transaction(async (tx) => {
    const res = await tx.delete(categories).where(and(eq(categories.tenantId, ctx.tenantId), eq(categories.id, id))).returning();
    if (!res.length) throw new UserError("Category not found.");
    await audit(tx, ctx.tenantId, ctx.actor, { action: "category.remove", entity: "category", entityId: id, details: { name: res[0].name } });
  });
}

// ── Leave types ─────────────────────────────────────────────────────

const leaveTypeInput = z.object({
  code: z.string().trim().toUpperCase().min(1, "Code is required").max(6, "Code: at most 6 letters").regex(/^[A-Z0-9]+$/, "Code: letters and digits only"),
  name: z.string().trim().min(2, "Name is required").max(40),
  paid: z.boolean(),
  daysPerYear: z.number().min(0).max(365),
  accrual: z.enum(["yearly", "monthly"]),
  carryForwardMax: z.number().min(0).max(365),
  categoryIds: z.array(z.string().uuid()),
  active: z.boolean(),
});

export async function saveLeaveType(db: Db, ctx: HrCtx, id: string | null, raw: unknown) {
  assertAdmin(ctx.user);
  const p = leaveTypeInput.safeParse(raw);
  if (!p.success) throw new UserError(firstError(p.error));
  const v = p.data;
  if (["P", "A", "L", "CO", "OD", "WO", "H"].includes(v.code)) throw new UserError(`${v.code} is already an attendance code. Pick another.`);
  const cats = await db.select({ id: categories.id }).from(categories).where(eq(categories.tenantId, ctx.tenantId));
  const known = new Set(cats.map((c) => c.id));
  if (v.categoryIds.some((c) => !known.has(c))) throw new UserError("Unknown category.");
  const [clash] = await db.select({ id: leaveTypes.id }).from(leaveTypes).where(and(eq(leaveTypes.tenantId, ctx.tenantId), eq(leaveTypes.code, v.code)));
  if (clash && clash.id !== id) throw new UserError(`Leave code ${v.code} is already used.`);
  await db.transaction(async (tx) => {
    let typeId = id;
    if (id) {
      const res = await tx.update(leaveTypes).set(v).where(and(eq(leaveTypes.tenantId, ctx.tenantId), eq(leaveTypes.id, id))).returning({ id: leaveTypes.id });
      if (!res.length) throw new UserError("Leave type not found.");
    } else {
      const [row] = await tx.insert(leaveTypes).values({ tenantId: ctx.tenantId, ...v, sort: 50 }).returning({ id: leaveTypes.id });
      typeId = row.id;
    }
    await audit(tx, ctx.tenantId, ctx.actor, { action: id ? "leave-type.edit" : "leave-type.add", entity: "leave-type", entityId: typeId, details: v });
  });
}

/** HR sets a leave year's opening balance (e.g. the balance carried over from Pagar Book). */
export async function setLeaveOpening(db: Db, ctx: HrCtx, input: { employeeId: string; leaveTypeId: string; year: number; days: number; reason: string }) {
  assertAdmin(ctx.user);
  const reason = input.reason.trim();
  if (reason.length < 3) throw new UserError("Write a short reason (at least 3 letters).");
  if (!Number.isFinite(input.days) || input.days < 0 || input.days > 365) throw new UserError("Opening days: 0 to 365.");
  if (!Number.isInteger(input.year) || input.year < 2000 || input.year > 2100) throw new UserError("Pick the leave year.");
  const emp = await employeeInScope(db, ctx, input.employeeId);
  assertNotOwnRecord(ctx.user, emp.id, OWN_CHANGE);
  const [type] = await db.select().from(leaveTypes).where(and(eq(leaveTypes.tenantId, ctx.tenantId), eq(leaveTypes.id, input.leaveTypeId)));
  if (!type) throw new UserError("Leave type not found.");
  const days = Math.round(input.days * 100) / 100;
  await db.transaction(async (tx) => {
    await tx
      .insert(leaveOpenings)
      .values({ tenantId: ctx.tenantId, employeeId: emp.id, leaveTypeId: type.id, year: input.year, days, setBy: ctx.user.id })
      .onConflictDoUpdate({ target: [leaveOpenings.employeeId, leaveOpenings.leaveTypeId, leaveOpenings.year], set: { days, setBy: ctx.user.id, setAt: new Date() } });
    await audit(tx, ctx.tenantId, ctx.actor, { action: "leave.opening", entity: "employee", entityId: emp.id, employeeId: emp.id, details: { leave: type.code, year: input.year, days }, reason });
  });
}

// ── Document types ──────────────────────────────────────────────────

export async function saveDocumentType(db: Db, ctx: HrCtx, id: string | null, raw: { name: string; employeeVisible: boolean; active: boolean }) {
  assertAdmin(ctx.user);
  const name = raw.name.trim();
  if (name.length < 2 || name.length > 60) throw new UserError("Give the document type a name (2–60 letters).");
  const [clash] = await db.select({ id: documentTypes.id }).from(documentTypes).where(and(eq(documentTypes.tenantId, ctx.tenantId), eq(documentTypes.name, name)));
  if (clash && clash.id !== id) throw new UserError(`${name} already exists.`);
  const v = { name, employeeVisible: raw.employeeVisible, active: raw.active };
  await db.transaction(async (tx) => {
    let typeId = id;
    if (id) {
      const res = await tx.update(documentTypes).set(v).where(and(eq(documentTypes.tenantId, ctx.tenantId), eq(documentTypes.id, id))).returning({ id: documentTypes.id });
      if (!res.length) throw new UserError("Document type not found.");
    } else {
      const [row] = await tx.insert(documentTypes).values({ tenantId: ctx.tenantId, ...v, sort: 50 }).returning({ id: documentTypes.id });
      typeId = row.id;
    }
    await audit(tx, ctx.tenantId, ctx.actor, { action: id ? "document-type.edit" : "document-type.add", entity: "document-type", entityId: typeId, details: v });
  });
}

// ── Rules (tenants.settings) ────────────────────────────────────────

export async function saveRules(db: Db, ctx: HrCtx, raw: Record<string, unknown>) {
  assertAdmin(ctx.user);
  const p = tenantSettingsSchema.safeParse(raw);
  if (!p.success) throw new UserError(firstError(p.error));
  await db.transaction(async (tx) => {
    const [t] = await tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, ctx.tenantId));
    const before = readSettings(t?.settings);
    await tx.update(tenants).set({ settings: { ...(t?.settings ?? {}), ...p.data } }).where(eq(tenants.id, ctx.tenantId));
    await audit(tx, ctx.tenantId, ctx.actor, { action: "rules.edit", entity: "tenant", entityId: ctx.tenantId, details: { from: before, to: p.data } });
  });
}

// ── Switches a tenant may set itself ────────────────────────────────


// ── Devices ─────────────────────────────────────────────────────────

export async function saveDevice(db: Db, ctx: HrCtx, id: string | null, raw: { serial: string; name: string; unitId: string; active: boolean }) {
  assertAdmin(ctx.user);
  if (!(await loadFeatures(db, ctx.tenantId)).devices) throw new UserError("Face devices are switched off for your company.");
  const serial = raw.serial.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,40}$/.test(serial)) throw new UserError("Serial: 4–40 letters or digits, as printed on the device.");
  const [unit] = await db.select({ id: units.id }).from(units).where(and(eq(units.tenantId, ctx.tenantId), eq(units.id, raw.unitId)));
  if (!unit) throw new UserError("Choose the unit.");
  const [clash] = await db.select({ id: devices.id, tenantId: devices.tenantId }).from(devices).where(id ? and(eq(devices.serial, serial), ne(devices.id, id)) : eq(devices.serial, serial));
  if (clash) throw new UserError(clash.tenantId === ctx.tenantId ? `Device ${serial} is already added.` : `Device ${serial} is registered elsewhere. Check the serial, or ask ROQIT.`);
  const v = { serial, name: raw.name.trim().slice(0, 60), unitId: unit.id, active: raw.active };
  await db.transaction(async (tx) => {
    let deviceId = id;
    if (id) {
      const res = await tx.update(devices).set(v).where(and(eq(devices.tenantId, ctx.tenantId), eq(devices.id, id))).returning({ id: devices.id });
      if (!res.length) throw new UserError("Device not found.");
    } else {
      const [row] = await tx.insert(devices).values({ tenantId: ctx.tenantId, ...v }).returning({ id: devices.id });
      deviceId = row.id;
    }
    await audit(tx, ctx.tenantId, ctx.actor, { action: id ? "device.edit" : "device.add", entity: "device", entityId: deviceId, details: v });
  });
}
