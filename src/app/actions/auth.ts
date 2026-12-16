"use server";

import { and, eq, ne } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { employees, users } from "@/db/schema";
import { audit } from "@/lib/audit";
import { challengeInfo, tryIssueOtp, verifyOtp } from "@/lib/ops-otp";
import { identifierKind, normaliseEmail, normaliseMobile, sameMobile, type OtpAudience, type OtpChannel } from "@/lib/otp";
import { clearOtpPending, clearSession, currentTenant, readOtpPending, setOtpPending, setSession, tenantConfig } from "@/lib/session";

const fail = (path: string, msg: string) => redirect(`${path}?err=${encodeURIComponent(msg)}`);

// ── HR sign-in by a one-time code (REQ-002) ─────────────────────────
// The code step looks the same whether or not the email or mobile belongs to someone: a code is sent only when it does.

const WRONG_CODE = "Wrong or expired code.";
const SUSPENDED_HR = "This company's HRMS is suspended. Contact ROQIT.";

/** The one active HR user of this tenant with this (normalised) email or mobile, else null. */
async function findHrUser(tenantId: string, channel: OtpChannel, identifier: string) {
  if (channel === "email") {
    const [u] = await db.select({ id: users.id }).from(users).where(and(eq(users.tenantId, tenantId), eq(users.email, identifier), eq(users.active, true)));
    return u?.id ?? null;
  }
  const rows = await db
    .select({ id: users.id, mobile: users.mobile })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.active, true), ne(users.mobile, "")));
  const hits = sameMobile(rows, identifier);
  // Saving a user refuses a mobile another active HR user has; if two share one anyway, neither gets a code.
  return hits.length === 1 ? hits[0].id : null;
}

/** Issues a code (sent only when there is a subject). Returns the challenge id, or the refusal message (cooldown, limit). */
function tryIssue(audience: OtpAudience, tenantId: string, channel: OtpChannel, identifier: string, subject: string | null) {
  return tryIssueOtp(db, { audience, tenantId, identifier, channel, subject });
}

async function issueHrCode(tenantId: string, channel: OtpChannel, identifier: string) {
  return tryIssue("hr", tenantId, channel, identifier, await findHrUser(tenantId, channel, identifier));
}

export async function requestHrCode(fd: FormData) {
  const tenant = await currentTenant();
  if (tenant.status !== "active") fail("/login", SUSPENDED_HR);
  const raw = String(fd.get("identifier") ?? "");
  const kind = identifierKind(raw);
  if (!kind) fail("/login", "Enter your work email or mobile number.");
  const identifier = kind === "email" ? normaliseEmail(raw)! : normaliseMobile(raw)!;
  const r = await issueHrCode(tenant.id, kind === "email" ? "email" : "sms", identifier);
  if ("err" in r) fail("/login", r.err);
  else await setOtpPending("hr", { c: r.id, t: tenant.id });
  redirect("/login");
}

export async function resendHrCode() {
  const tenant = await currentTenant();
  if (tenant.status !== "active") fail("/login", SUSPENDED_HR);
  const pending = await readOtpPending("hr", tenant.id);
  const info = pending && (await challengeInfo(db, { challengeId: pending.c, audience: "hr", tenantId: tenant.id }));
  if (!info) {
    await clearOtpPending("hr");
    fail("/login", "Enter your work email or mobile number.");
  }
  const r = await issueHrCode(tenant.id, info!.channel, info!.identifier);
  if ("err" in r) fail("/login", r.err);
  else await setOtpPending("hr", { c: r.id, t: tenant.id });
  redirect(`/login?ok=${encodeURIComponent("We sent a new code.")}`);
}

export async function verifyHrCode(fd: FormData) {
  const tenant = await currentTenant();
  if (tenant.status !== "active") fail("/login", SUSPENDED_HR);
  const pending = await readOtpPending("hr", tenant.id);
  if (!pending) fail("/login", WRONG_CODE);
  const challengeId = pending!.c;
  const info = await challengeInfo(db, { challengeId, audience: "hr", tenantId: tenant.id });
  const r = await verifyOtp(db, { challengeId, audience: "hr", tenantId: tenant.id, code: String(fd.get("code") ?? "") });
  if (!r.ok || !info) fail("/login", WRONG_CODE);
  const userId = (r as { subjectId: string }).subjectId;
  const [user] = await db.select().from(users).where(and(eq(users.tenantId, tenant.id), eq(users.id, userId), eq(users.active, true)));
  if (!user) fail("/login", WRONG_CODE);
  await setSession("hr", user!.id, tenant.id);
  await clearOtpPending("hr");
  await audit(db, tenant.id, { kind: "user", id: user!.id, name: user!.name }, { action: "login", entity: "user", entityId: user!.id, details: { via: "otp", channel: info!.channel } });
  redirect("/");
}

/** "Use a different email or mobile": back to the first step. */
export async function cancelHrCode() {
  await clearOtpPending("hr");
  redirect("/login");
}

export async function logoutHr() {
  await clearSession("hr");
  redirect("/login");
}

// ── Employee phone sign-in by a code sent to the mobile on record (REQ-003) ──
// As for HR, the code step looks the same whether or not the mobile belongs to an employee.

const EMP_LOGIN = "/m/login";
const SUSPENDED_EMP = "This company's HRMS is suspended.";
const EMP_APP_OFF = "The employee app is not on for your company. Ask HR.";
const SHARED_MOBILE = "This mobile is on more than one employee. Ask HR to fix it.";
const ENTER_MOBILE = "Enter your mobile number.";

/** The tenant, if its employees may sign in now; otherwise back to the page with the reason. */
async function employeeAppTenant() {
  const tenant = await currentTenant();
  if (tenant.status !== "active") fail(EMP_LOGIN, SUSPENDED_EMP);
  if (!(await tenantConfig(tenant.id)).features["employee-app"]) fail(EMP_LOGIN, EMP_APP_OFF);
  return tenant;
}

/** The one active employee of this tenant whose stored mobile, normalised, is this one; "shared" when there are more. */
async function findEmployeeByMobile(tenantId: string, mobile: string): Promise<string | "shared" | null> {
  const rows = await db
    .select({ id: employees.id, mobile: employees.mobile })
    .from(employees)
    .where(and(eq(employees.tenantId, tenantId), eq(employees.active, true), ne(employees.mobile, "")));
  const hits = sameMobile(rows, mobile);
  return hits.length > 1 ? "shared" : (hits[0]?.id ?? null);
}

async function issueEmployeeCode(tenantId: string, mobile: string): Promise<{ id: string } | { err: string }> {
  const subject = await findEmployeeByMobile(tenantId, mobile);
  if (subject === "shared") return { err: SHARED_MOBILE };
  return tryIssue("emp", tenantId, "sms", mobile, subject);
}

export async function requestEmployeeCode(fd: FormData) {
  const tenant = await employeeAppTenant();
  const mobile = normaliseMobile(String(fd.get("mobile") ?? ""));
  if (!mobile) fail(EMP_LOGIN, ENTER_MOBILE);
  const r = await issueEmployeeCode(tenant.id, mobile!);
  if ("err" in r) fail(EMP_LOGIN, r.err);
  else await setOtpPending("emp", { c: r.id, t: tenant.id });
  redirect(EMP_LOGIN);
}

export async function resendEmployeeCode() {
  const tenant = await employeeAppTenant();
  const pending = await readOtpPending("emp", tenant.id);
  const info = pending && (await challengeInfo(db, { challengeId: pending.c, audience: "emp", tenantId: tenant.id }));
  if (!info) {
    await clearOtpPending("emp");
    fail(EMP_LOGIN, ENTER_MOBILE);
  }
  const r = await issueEmployeeCode(tenant.id, info!.identifier);
  if ("err" in r) fail(EMP_LOGIN, r.err);
  else await setOtpPending("emp", { c: r.id, t: tenant.id });
  redirect(`${EMP_LOGIN}?ok=${encodeURIComponent("We sent a new code.")}`);
}

export async function verifyEmployeeCode(fd: FormData) {
  const tenant = await employeeAppTenant();
  const pending = await readOtpPending("emp", tenant.id);
  if (!pending) fail(EMP_LOGIN, WRONG_CODE);
  const challengeId = pending!.c;
  const r = await verifyOtp(db, { challengeId, audience: "emp", tenantId: tenant.id, code: String(fd.get("code") ?? "") });
  if (!r.ok) fail(EMP_LOGIN, WRONG_CODE);
  const employeeId = (r as { subjectId: string }).subjectId;
  const [emp] = await db
    .select()
    .from(employees)
    .where(and(eq(employees.tenantId, tenant.id), eq(employees.id, employeeId), eq(employees.active, true)));
  if (!emp) fail(EMP_LOGIN, WRONG_CODE);
  await setSession("emp", emp!.id, tenant.id);
  await clearOtpPending("emp");
  await audit(db, tenant.id, { kind: "employee", id: emp!.id, name: emp!.name }, { action: "login", entity: "employee", entityId: emp!.id, employeeId: emp!.id, details: { via: "otp", channel: "sms" } });
  redirect("/m");
}

/** "Use a different mobile": back to the first step. */
export async function cancelEmployeeCode() {
  await clearOtpPending("emp");
  redirect(EMP_LOGIN);
}

export async function logoutEmployee() {
  await clearSession("emp");
  redirect("/m/login");
}
