// Rules a tenant's HR Admin can change (stored in tenants.settings, like ROQIT's tenant settings).
import { z } from "zod";

export const tenantSettingsSchema = z.object({
  /** OT counts from this many minutes past the shift … */
  otMinMinutes: z.number().int().min(0).max(240).default(30),
  /** … in steps of this many minutes. */
  otStepMinutes: z.number().int().min(1).max(120).default(30),
  /** 1 = January (calendar year), 4 = April (financial year) */
  leaveYearStartMonth: z.number().int().min(1).max(12).default(1),
  /** Days an employee may regularise in one week (Monday–Sunday), with the regularisation switch on. */
  regularisePerWeek: z.number().int().min(1).max(7).default(1),
  /** Missed-punch fixes an employee may ask for in one week (Monday–Sunday), with the punch-fix switch on (REQ-019). */
  punchFixPerWeek: z.number().int().min(1).max(7).default(2),
  /** Grace for late and early marks: inside it a day isn't marked; past it, minutes count from the shift edge. */
  graceMin: z.number().int().min(0).max(120).default(10),
});

export type TenantSettings = z.infer<typeof tenantSettingsSchema>;

export const DEFAULT_SETTINGS: TenantSettings = tenantSettingsSchema.parse({});

/** Bad or missing values fall back to the defaults, key by key. */
export function readSettings(raw: unknown): TenantSettings {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
  for (const [k, field] of Object.entries(tenantSettingsSchema.shape)) {
    const r = field.safeParse(obj[k]);
    if (r.success && obj[k] !== undefined) out[k] = r.data;
  }
  return out as TenantSettings;
}
