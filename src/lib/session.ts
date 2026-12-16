// Sessions and request context (Next.js only). HR, employee and platform sessions use separate cookies.
import { and, asc, eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/db";
import {
  categories,
  employees,
  platformAdmins,
  tenants,
  units,
  users,
  type Category,
  type Employee,
  type PlatformAdmin,
  type Tenant,
  type Unit,
  type User,
} from "@/db/schema";
import type { Actor } from "./audit";
import { loadFeatures, type FeatureKey, type Features } from "./features";
import type { HrCtx } from "./hrctx";
import { checkPending, PENDING_MAX_AGE_SEC, type OtpPending } from "./otp";
import { requestRights, type RequestRights } from "./requests";
import { allowedUnitIds } from "./scope";
import { secretFromEnv, sign, unsign } from "./signed";
import { isPlatformHost, requestHost, tenantSlugFromHost } from "./tenant-host";
import { readSettings, type TenantSettings } from "./tenant-settings";
import { todayIst } from "./time";

type Kind = "hr" | "emp" | "platform";
const COOKIE: Record<Kind, string> = { hr: "hrms_hr", emp: "hrms_emp", platform: "hrms_platform" };
const MAX_AGE: Record<Kind, number> = { hr: 12 * 3600, emp: 30 * 86400, platform: 8 * 3600 };
/** The platform console has no tenant; its sessions carry this instead. */
const PLATFORM = "platform";

interface SessionPayload {
  k: Kind;
  id: string;
  t: string;
  exp: number;
}

export async function setSession(kind: Kind, id: string, tenantId: string): Promise<void> {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE[kind];
  const value = sign({ k: kind, id, t: tenantId, exp } satisfies SessionPayload, secretFromEnv("SESSION_SECRET"));
  (await cookies()).set(COOKIE[kind], value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "1",
    path: "/",
    maxAge: MAX_AGE[kind],
  });
}

export async function clearSession(kind: Kind): Promise<void> {
  (await cookies()).delete(COOKIE[kind]);
}

async function readSession(kind: Kind, tenantId: string): Promise<SessionPayload | null> {
  const raw = (await cookies()).get(COOKIE[kind])?.value;
  const s = unsign<SessionPayload>(raw, secretFromEnv("SESSION_SECRET"));
  if (!s || s.k !== kind || s.t !== tenantId || typeof s.exp !== "number" || s.exp * 1000 < Date.now()) return null;
  return s;
}

export const currentTenant = cache(async (): Promise<Tenant> => {
  const host = requestHost(await headers());
  const slug = tenantSlugFromHost(host, process.env.DEFAULT_TENANT ?? "");
  const [t] = await db.select().from(tenants).where(eq(tenants.slug, slug));
  if (!t) notFound();
  return t;
});

/** The tenant's switches and rules, once per request. */
export const tenantConfig = cache(async (tenantId: string): Promise<{ features: Features; settings: TenantSettings; categories: Category[] }> => {
  const [features, [t], cats] = await Promise.all([
    loadFeatures(db, tenantId),
    db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)),
    db.select().from(categories).where(eq(categories.tenantId, tenantId)).orderBy(asc(categories.sort), asc(categories.name)),
  ]);
  return { features, settings: readSettings(t?.settings), categories: cats };
});

export interface HrPage extends HrCtx {
  tenant: Tenant;
  /** Units this user may see, by code */
  units: Unit[];
  isAdmin: boolean;
  features: Features;
  settings: TenantSettings;
  categories: Category[];
  categoryById: Map<string, Category>;
}

export const getHr = cache(async (): Promise<HrPage | null> => {
  const tenant = await currentTenant();
  if (tenant.status !== "active") return null;
  const s = await readSession("hr", tenant.id);
  if (!s) return null;
  const [user] = await db.select().from(users).where(and(eq(users.tenantId, tenant.id), eq(users.id, s.id), eq(users.active, true)));
  if (!user) return null;
  const all = await db.select().from(units).where(eq(units.tenantId, tenant.id)).orderBy(asc(units.code));
  const allowed = allowedUnitIds(user, all.map((u) => u.id));
  const actor: Actor = { kind: "user", id: user.id, name: user.name };
  const cfg = await tenantConfig(tenant.id);
  return {
    tenant,
    tenantId: tenant.id,
    user,
    allowed,
    units: all.filter((u) => allowed.includes(u.id)),
    isAdmin: user.role === "hr_admin",
    actor,
    today: todayIst(),
    ...cfg,
    categoryById: new Map(cfg.categories.map((c) => [c.id, c])),
  };
});

export async function requireHr(): Promise<HrPage> {
  const ctx = await getHr();
  if (!ctx) redirect("/login");
  return ctx;
}

export async function requireAdmin(): Promise<HrPage> {
  const ctx = await requireHr();
  if (!ctx.isAdmin) redirect("/?err=" + encodeURIComponent("Only an HR Admin can open Settings."));
  return ctx;
}

/** A page that belongs to a switched-off feature doesn't exist for this tenant. */
export async function requireHrFeature(key: FeatureKey): Promise<HrPage> {
  const ctx = await requireHr();
  if (!ctx.features[key]) notFound();
  return ctx;
}

export interface EmpPage {
  tenant: Tenant;
  employee: Employee;
  unit: Unit;
  category: Category;
  today: string;
  features: Features;
  settings: TenantSettings;
  /** What this employee may see on the phone: switch AND category */
  can: {
    checkin: boolean;
    leave: boolean;
    leaveRequests: boolean;
    documents: boolean;
    payslips: boolean;
    overtime: boolean;
    /** Reporting managers and the org chart */
    managers: boolean;
    /** Comp-off balance and claims */
    compOff: boolean;
    /** What they may ask for */
    requests: RequestRights;
    /** At least one kind of request: the Requests tab */
    anyRequest: boolean;
  };
}

export const getEmployee = cache(async (): Promise<EmpPage | null> => {
  const tenant = await currentTenant();
  if (tenant.status !== "active") return null;
  const cfg = await tenantConfig(tenant.id);
  if (!cfg.features["employee-app"]) return null;
  const s = await readSession("emp", tenant.id);
  if (!s) return null;
  const [employee] = await db
    .select()
    .from(employees)
    .where(and(eq(employees.tenantId, tenant.id), eq(employees.id, s.id), eq(employees.active, true)));
  if (!employee) return null;
  const [unit] = await db.select().from(units).where(eq(units.id, employee.unitId));
  const category = cfg.categories.find((c) => c.id === employee.categoryId)!;
  const f = cfg.features;
  const rights = requestRights(f, category);
  return {
    tenant,
    employee,
    unit,
    category,
    today: todayIst(),
    features: f,
    settings: cfg.settings,
    can: {
      checkin: f["employee-app.checkin"] && employee.phoneCheckin,
      leave: f.leave && category.leave,
      // Leave requests are open to every employee (REQ-009); balances still follow the switch and category.
      leaveRequests: true,
      documents: f["documents.employee-view"] && category.documents,
      payslips: f.payslips && category.payslips,
      overtime: f.overtime && category.earnsOt,
      managers: f.managers,
      compOff: rights.comp_off,
      requests: rights,
      anyRequest: Object.values(rights).some(Boolean),
    },
  };
});

export async function requireEmployee(): Promise<EmpPage> {
  const ctx = await getEmployee();
  if (!ctx) redirect("/m/login");
  return ctx;
}

// ── ROQIT platform console ─────────────────────────────────────────

export const getPlatformAdmin = cache(async (): Promise<PlatformAdmin | null> => {
  if (!isPlatformHost(requestHost(await headers()))) return null;
  const s = await readSession("platform", PLATFORM);
  if (!s) return null;
  const [a] = await db.select().from(platformAdmins).where(and(eq(platformAdmins.id, s.id), eq(platformAdmins.active, true)));
  return a ?? null;
});

export async function requirePlatformAdmin(): Promise<PlatformAdmin> {
  if (!isPlatformHost(requestHost(await headers()))) notFound();
  const a = await getPlatformAdmin();
  if (!a) redirect("/platform/login");
  return a;
}

export async function setPlatformSession(adminId: string): Promise<void> {
  await setSession("platform", adminId, PLATFORM);
}

// ── "Code sent" cookies for OTP sign-in (REQ-001) ──────────────────
// They carry the challenge id only, never the code.

const OTP_COOKIE: Record<Kind, string> = { hr: "hrms_otp_hr", emp: "hrms_otp_emp", platform: "hrms_otp_platform" };

/** tenantKey: the tenant id, or "platform" for the console. */
export async function setOtpPending(kind: Kind, payload: { c: string; t: string }): Promise<void> {
  const exp = Math.floor(Date.now() / 1000) + PENDING_MAX_AGE_SEC;
  const value = sign({ c: payload.c, k: kind, t: payload.t, exp } satisfies OtpPending, secretFromEnv("SESSION_SECRET"));
  (await cookies()).set(OTP_COOKIE[kind], value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "1",
    path: "/",
    maxAge: PENDING_MAX_AGE_SEC,
  });
}

export async function readOtpPending(kind: Kind, tenantKey: string): Promise<OtpPending | null> {
  const raw = (await cookies()).get(OTP_COOKIE[kind])?.value;
  const p = unsign<Partial<OtpPending>>(raw, secretFromEnv("SESSION_SECRET"));
  return checkPending(p, kind, tenantKey, new Date()) ? p : null;
}

export async function clearOtpPending(kind: Kind): Promise<void> {
  (await cookies()).delete(OTP_COOKIE[kind]);
}

export type { User };
