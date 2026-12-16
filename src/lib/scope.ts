// Who may see which unit. Every HR query goes through these helpers.
import type { HrRole } from "@/db/schema";

export class UserError extends Error {}
export class Forbidden extends UserError {
  constructor(message = "You don't have access to this.") {
    super(message);
  }
}

export interface HrScopeUser {
  role: HrRole;
  unitId: string | null;
}

/** Units this HR user may see, from all the tenant's units. */
export function allowedUnitIds(user: HrScopeUser, tenantUnitIds: string[]): string[] {
  if (user.role === "hr_admin") return [...tenantUnitIds];
  return user.unitId && tenantUnitIds.includes(user.unitId) ? [user.unitId] : [];
}

export function canSeeUnit(allowed: string[], unitId: string | null | undefined): boolean {
  return !!unitId && allowed.includes(unitId);
}

export function assertUnit(allowed: string[], unitId: string | null | undefined): asserts unitId is string {
  if (!canSeeUnit(allowed, unitId)) throw new Forbidden("You don't have access to this unit.");
}

export function assertAdmin(user: HrScopeUser): void {
  if (user.role !== "hr_admin") throw new Forbidden("Only an HR Admin can do this.");
}

/** Units the page should show: the chosen one if allowed, else all allowed. */
export function pickUnits(allowed: string[], chosen: string | undefined | null): string[] {
  if (chosen && chosen !== "all") {
    assertUnit(allowed, chosen);
    return [chosen];
  }
  return allowed;
}

/** The HR user's own linked employee record (REQ-010). False when the user has no link. */
export function isOwnRecord(user: { employeeId?: string | null }, employeeId: string | null | undefined): boolean {
  return !!user.employeeId && user.employeeId === employeeId;
}

/** Refuses an HR change to the user's own linked record (REQ-010 #8, #13). */
export function assertNotOwnRecord(user: { employeeId?: string | null }, employeeId: string, message: string): void {
  if (isOwnRecord(user, employeeId)) throw new Forbidden(message);
}

export const OWN_ADD = "Ask another HR user to add this for you, or ask for it on the phone app.";
export const OWN_REMOVE = "Ask another HR user to remove this for you.";
export const OWN_CHANGE = "Ask another HR user to change your own record.";

export const ROLE_LABEL: Record<HrRole, string> = { hr_admin: "HR Admin", unit_hr: "Unit HR" };
