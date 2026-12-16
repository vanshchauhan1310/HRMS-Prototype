// Per-tenant feature switches, the same way ROQIT does them (roqit-api packages/core/src/entitlements.ts):
//   - every switch is a dotted key with a default;
//   - a tenant's `entitlements` row (enabled, expires_at) overrides the default;
//   - a key is on only if every level of its chain is on ("leave.requests" needs "leave");
//   - an unknown key is off.
// Only ROQIT staff set switches, on the platform console. A tenant's HR Admin sees them read-only
// (Settings → Plan), and nothing in the tenant app can change them.
import { and, eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { entitlements } from "@/db/schema";

export interface FeatureDef {
  key: string;
  name: string;
  description: string;
  defaultEnabled: boolean;
}

/** The catalog. Order = the order on the switch screens. */
export const FEATURES = [
  {
    key: "employee-app",
    name: "Employee phone app",
    description: "Employees sign in on the phone with a code sent to their mobile and see their own attendance.",
    defaultEnabled: true,
  },
  {
    key: "employee-app.checkin",
    name: "Phone check-in",
    description: "Remote-site staff check in and out from the phone, inside the site's radius.",
    defaultEnabled: false,
  },
  {
    key: "employee-app.on-duty",
    name: "On-duty requests",
    description: "Employees ask for On-Duty days from the phone (work away from the unit, e.g. a customer visit). Approved days count as On-Duty.",
    defaultEnabled: false,
  },
  {
    key: "employee-app.regularise",
    name: "Regularisation",
    description:
      "Employees regularise a short day or a missed punch-out from the phone. Once approved, the day counts as present with full shift hours. How many days a week: Settings → Rules.",
    defaultEnabled: false,
  },
  {
    key: "employee-app.punch-fix",
    name: "Missed-punch fixes",
    description:
      "Employees ask from the phone for a forgotten check-in or check-out to be added at the real time. Once their manager or HR approves, the punch is added. How many a week: Settings → Rules.",
    defaultEnabled: false,
  },
  {
    key: "managers",
    name: "Reporting managers",
    description: "Each employee has a reporting manager. The org chart shows on the web and the phone; phone requests go to the manager first, and HR can still decide any of them.",
    defaultEnabled: false,
  },
  {
    key: "devices",
    name: "Face devices",
    description: "Face-recognition devices push punches to HRMS (ADMS cloud push). Settings → Devices maps each serial to a unit.",
    defaultEnabled: false,
  },
  {
    key: "overtime",
    name: "Overtime",
    description: "OT hours for categories that earn OT: the Overtime screen, report and Excel.",
    defaultEnabled: false,
  },
  {
    key: "leave",
    name: "Leave balances",
    description: "Leave types (PL, CL, SL …) with yearly or monthly credit, carry-forward and a balance per employee.",
    defaultEnabled: false,
  },
  {
    key: "leave.requests",
    name: "Leave requests from the phone",
    description: "No longer used: every company's employees can ask for leave on the phone, and HR on the web, whatever this switch says. Kept so existing settings stay valid.",
    defaultEnabled: false,
  },
  {
    key: "comp-off",
    name: "Comp-off",
    description: "Employees with leave claim a comp-off for working on a weekly off or holiday, then take that day off later. Comp-off balance per employee.",
    defaultEnabled: false,
  },
  {
    key: "documents",
    name: "Employee documents",
    description: "Documents in each employee's profile: upload, replace (old versions kept) and remove.",
    defaultEnabled: false,
  },
  {
    key: "documents.employee-view",
    name: "Documents on the phone",
    description: "Employees see their own documents on the phone, for categories and document types that allow it.",
    defaultEnabled: false,
  },
  {
    key: "payslips",
    name: "Payslips",
    description: "HR uploads payslip PDFs (file name = Employee ID); employees in payslip categories see them on the phone.",
    defaultEnabled: false,
  },
  {
    key: "sso",
    name: "Sign-in from ROQIT",
    description: "HR opens HRMS from the button in the ROQIT header, without a second sign-in.",
    defaultEnabled: false,
  },
] as const satisfies readonly FeatureDef[];

export type FeatureKey = (typeof FEATURES)[number]["key"];

const BY_KEY = new Map<string, FeatureDef>(FEATURES.map((f) => [f.key, f]));

export function featureDef(key: string): FeatureDef | undefined {
  return BY_KEY.get(key);
}

/** "leave.requests" → ["leave", "leave.requests"] */
export function keyChain(key: string): string[] {
  const parts = key.split(".");
  return parts.map((_, i) => parts.slice(0, i + 1).join("."));
}

export interface EntitlementState {
  enabled: boolean;
  expiresAt: Date | null;
}

function rowActive(r: EntitlementState, now: Date): boolean {
  return r.enabled && !(r.expiresAt && r.expiresAt.getTime() <= now.getTime());
}

/** Same rule as ROQIT's entitledFromRows: every level needs an active row, or no row and a default of true. */
export function entitledFromRows(rows: ReadonlyMap<string, EntitlementState>, key: string, now: Date = new Date()): boolean {
  if (!featureDef(key)) return false; // not in the catalog: off, even with a stray row
  for (const level of keyChain(key)) {
    const row = rows.get(level);
    if (row) {
      if (!rowActive(row, now)) return false;
    } else if (featureDef(level)?.defaultEnabled !== true) {
      return false;
    }
  }
  return true;
}

export type Features = Record<FeatureKey, boolean>;

export function resolveFeatures(rows: ReadonlyMap<string, EntitlementState>, now: Date = new Date()): Features {
  const out = {} as Features;
  for (const f of FEATURES) out[f.key] = entitledFromRows(rows, f.key, now);
  return out;
}

export async function loadEntitlementRows(db: DbOrTx, tenantId: string): Promise<Map<string, EntitlementState & { grantedAt: Date }>> {
  const rows = await db
    .select({ key: entitlements.key, enabled: entitlements.enabled, expiresAt: entitlements.expiresAt, grantedAt: entitlements.grantedAt })
    .from(entitlements)
    .where(eq(entitlements.tenantId, tenantId));
  return new Map(rows.map((r) => [r.key, r]));
}

export async function loadFeatures(db: DbOrTx, tenantId: string): Promise<Features> {
  return resolveFeatures(await loadEntitlementRows(db, tenantId));
}

/** Upsert an explicit row, so a default-on key can be switched off (ROQIT's setEntitlement). */
export async function setEntitlement(db: DbOrTx, p: { tenantId: string; key: string; enabled: boolean; grantedBy: string | null }): Promise<void> {
  await db
    .insert(entitlements)
    .values({ tenantId: p.tenantId, key: p.key, enabled: p.enabled, grantedBy: p.grantedBy })
    .onConflictDoUpdate({
      target: [entitlements.tenantId, entitlements.key],
      set: { enabled: p.enabled, grantedBy: p.grantedBy, grantedAt: new Date(), expiresAt: null },
    });
}

/** Back to the default: delete the row. */
export async function clearEntitlement(db: DbOrTx, tenantId: string, key: string): Promise<void> {
  await db.delete(entitlements).where(and(eq(entitlements.tenantId, tenantId), eq(entitlements.key, key)));
}
