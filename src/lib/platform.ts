// The ROQIT platform console: create tenants, switch features per tenant, suspend a tenant.
// Like ROQIT's tenant provisioning, a new tenant gets an explicit entitlement row for every switch.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db, DbOrTx } from "@/db";
import { categories, documentTypes, leaveTypes, shifts, tenants, units, users, type PlatformAdmin } from "@/db/schema";
import { audit, type Actor } from "./audit";
import { clearEntitlement, FEATURES, featureDef, setEntitlement } from "./features";
import { firstError } from "./ops-employees";
import { hashPassword, MIN_PASSWORD_LENGTH } from "./password";
import { UserError } from "./scope";

/** Host names that can never be a tenant's slug. */
export const RESERVED_SLUGS = new Set(["admin", "platform", "www", "api", "app", "hrms", "localhost", "static", "assets", "mail"]);

export function platformActor(a: PlatformAdmin): Actor {
  return { kind: "platform", id: a.id, name: `${a.name} (ROQIT)` };
}

/**
 * Starting configuration for a new tenant. Every value can be changed by the tenant's HR Admin.
 * The leave days are common Indian defaults, to be confirmed with each client.
 */
export async function provisionDefaults(tx: DbOrTx, tenantId: string) {
  const [regular] = await tx
    .insert(categories)
    .values([
      { tenantId, code: "regular", name: "Regular", payslips: true, documents: true, leave: true, sort: 1 },
      { tenantId, code: "contractual", name: "Contractual", sort: 2 },
      { tenantId, code: "ot", name: "OT", earnsOt: true, sort: 3 },
    ])
    .returning();
  await tx.insert(leaveTypes).values([
    { tenantId, code: "PL", name: "Paid / earned leave", paid: true, daysPerYear: 15, accrual: "monthly", carryForwardMax: 30, categoryIds: [regular.id], sort: 1 },
    { tenantId, code: "CL", name: "Casual leave", paid: true, daysPerYear: 7, accrual: "yearly", carryForwardMax: 0, categoryIds: [regular.id], sort: 2 },
    { tenantId, code: "SL", name: "Sick leave", paid: true, daysPerYear: 7, accrual: "yearly", carryForwardMax: 0, categoryIds: [regular.id], sort: 3 },
  ]);
  await tx.insert(documentTypes).values(
    ["Aadhaar", "PAN", "Bank details", "Offer / appointment letter", "Certificates", "Other"].map((name, i) => ({
      tenantId,
      name,
      employeeVisible: true,
      sort: i + 1,
    })),
  );
}

const newTenantInput = z.object({
  name: z.string().trim().min(2, "Company name is required").max(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, "Web name is required")
    .max(40)
    .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "Web name: small letters, digits and - (not at the ends)"),
  adminName: z.string().trim().min(2, "HR Admin's name is required").max(80),
  adminEmail: z.string().trim().toLowerCase().email("HR Admin's email is not valid"),
  adminPassword: z.string().min(MIN_PASSWORD_LENGTH, `Password: at least ${MIN_PASSWORD_LENGTH} characters`),
  unitName: z.string().trim().min(2, "First unit's name is required").max(60),
  features: z.array(z.string()),
});

export async function createTenant(db: Db, admin: PlatformAdmin, raw: unknown): Promise<string> {
  const p = newTenantInput.safeParse(raw);
  if (!p.success) throw new UserError(firstError(p.error));
  const v = p.data;
  if (RESERVED_SLUGS.has(v.slug)) throw new UserError(`"${v.slug}" is reserved. Pick another web name.`);
  const [clash] = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, v.slug));
  if (clash) throw new UserError(`A company already uses ${v.slug}.`);
  const on = new Set(v.features.filter((k) => featureDef(k)));
  return db.transaction(async (tx) => {
    const [t] = await tx.insert(tenants).values({ slug: v.slug, name: v.name }).returning();
    await provisionDefaults(tx, t.id);
    const [unit] = await tx.insert(units).values({ tenantId: t.id, code: "U1", name: v.unitName, kind: "factory" }).returning();
    await tx.insert(shifts).values({ tenantId: t.id, unitId: unit.id, name: "General", startMin: 540, endMin: 1050 });
    await tx.insert(users).values({ tenantId: t.id, email: v.adminEmail, name: v.adminName, role: "hr_admin", passwordHash: hashPassword(v.adminPassword) });
    for (const f of FEATURES) await setEntitlement(tx, { tenantId: t.id, key: f.key, enabled: on.has(f.key), grantedBy: admin.id });
    await audit(tx, t.id, platformActor(admin), { action: "tenant.create", entity: "tenant", entityId: t.id, details: { slug: v.slug, features: [...on], hrAdmin: v.adminEmail } });
    return t.id;
  });
}

/** mode "default" deletes the row, so the switch follows its default again. */
export async function setFeatureForTenant(db: Db, admin: PlatformAdmin, tenantId: string, key: string, mode: "on" | "off" | "default") {
  if (!featureDef(key)) throw new UserError("Unknown switch.");
  await db.transaction(async (tx) => {
    const [t] = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId));
    if (!t) throw new UserError("Company not found.");
    if (mode === "default") await clearEntitlement(tx, tenantId, key);
    else await setEntitlement(tx, { tenantId, key, enabled: mode === "on", grantedBy: admin.id });
    await audit(tx, tenantId, platformActor(admin), { action: `feature.${mode}`, entity: "feature", entityId: key });
  });
}

export async function setTenantStatus(db: Db, admin: PlatformAdmin, tenantId: string, status: "active" | "suspended", reason: string) {
  if (reason.trim().length < 3) throw new UserError("Write a short reason.");
  await db.transaction(async (tx) => {
    const res = await tx.update(tenants).set({ status }).where(eq(tenants.id, tenantId)).returning();
    if (!res.length) throw new UserError("Company not found.");
    await audit(tx, tenantId, platformActor(admin), { action: `tenant.${status}`, entity: "tenant", entityId: tenantId, reason: reason.trim() });
  });
}

/** Support: add an HR Admin to a tenant, or reset an existing one's password. */
export async function upsertTenantAdmin(db: Db, admin: PlatformAdmin, tenantId: string, raw: { email: string; name: string; password: string }) {
  const email = raw.email.trim().toLowerCase();
  if (!z.string().email().safeParse(email).success) throw new UserError("Enter a valid email.");
  if (raw.password.length < MIN_PASSWORD_LENGTH) throw new UserError(`Password: at least ${MIN_PASSWORD_LENGTH} characters.`);
  await db.transaction(async (tx) => {
    const [u] = await tx.select().from(users).where(and(eq(users.tenantId, tenantId), eq(users.email, email)));
    if (u) {
      await tx.update(users).set({ role: "hr_admin", unitId: null, active: true, passwordHash: hashPassword(raw.password) }).where(eq(users.id, u.id));
    } else {
      if (raw.name.trim().length < 2) throw new UserError("Give the new HR Admin a name.");
      await tx.insert(users).values({ tenantId, email, name: raw.name.trim(), role: "hr_admin", passwordHash: hashPassword(raw.password) });
    }
    await audit(tx, tenantId, platformActor(admin), { action: u ? "user.password" : "user.add", entity: "user", details: { email, role: "hr_admin" } });
  });
}
