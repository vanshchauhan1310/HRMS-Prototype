"use server";

import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { platformAdmins } from "@/db/schema";
import { runAndRedirect, withMessage } from "@/lib/flash";
import { platformAudit } from "@/lib/audit";
import { challengeInfo, tryIssueOtp, verifyOtp } from "@/lib/ops-otp";
import { normaliseEmail, PLATFORM_KEY } from "@/lib/otp";
import { createTenant, setFeatureForTenant, setTenantStatus, upsertTenantAdmin } from "@/lib/platform";
import { UserError } from "@/lib/scope";
import { isPlatformHost, requestHost } from "@/lib/tenant-host";
import { clearOtpPending, clearSession, readOtpPending, requirePlatformAdmin, setOtpPending, setPlatformSession } from "@/lib/session";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

// ── Console sign-in by a code sent to the staff email (REQ-004) ────
// No tenant: codes have tenant_id null and audience "platform". As for HR, the code step looks the same whether
// or not the email belongs to an active platform admin; a code is sent only when it does.

const PLATFORM_LOGIN = "/platform/login";
const WRONG_CODE = "Wrong or expired code.";
const ENTER_EMAIL = "Enter your email.";
const failLogin = (msg: string) => redirect(withMessage(PLATFORM_LOGIN, "err", msg));

/** On a company's address the console doesn't exist: back to that company's sign-in, and no code. */
async function platformHostOnly() {
  if (!isPlatformHost(requestHost(await headers()))) redirect("/login");
}

async function issuePlatformCode(email: string) {
  const [a] = await db.select({ id: platformAdmins.id }).from(platformAdmins).where(and(eq(platformAdmins.email, email), eq(platformAdmins.active, true)));
  return tryIssueOtp(db, { audience: "platform", tenantId: null, identifier: email, channel: "email", subject: a?.id ?? null });
}

export async function requestPlatformCode(fd: FormData) {
  await platformHostOnly();
  const email = normaliseEmail(String(fd.get("email") ?? ""));
  if (!email) failLogin(ENTER_EMAIL);
  const r = await issuePlatformCode(email!);
  if ("err" in r) failLogin(r.err);
  else await setOtpPending("platform", { c: r.id, t: PLATFORM_KEY });
  redirect(PLATFORM_LOGIN);
}

export async function resendPlatformCode() {
  await platformHostOnly();
  const pending = await readOtpPending("platform", PLATFORM_KEY);
  const info = pending && (await challengeInfo(db, { challengeId: pending.c, audience: "platform", tenantId: null }));
  if (!info) {
    await clearOtpPending("platform");
    failLogin(ENTER_EMAIL);
  }
  const r = await issuePlatformCode(info!.identifier);
  if ("err" in r) failLogin(r.err);
  else await setOtpPending("platform", { c: r.id, t: PLATFORM_KEY });
  redirect(withMessage(PLATFORM_LOGIN, "ok", "We sent a new code."));
}

export async function verifyPlatformCode(fd: FormData) {
  await platformHostOnly();
  const pending = await readOtpPending("platform", PLATFORM_KEY);
  if (!pending) failLogin(WRONG_CODE);
  const r = await verifyOtp(db, { challengeId: pending!.c, audience: "platform", tenantId: null, code: String(fd.get("code") ?? "") });
  if (!r.ok) failLogin(WRONG_CODE);
  const adminId = (r as { subjectId: string }).subjectId;
  const [a] = await db.select().from(platformAdmins).where(and(eq(platformAdmins.id, adminId), eq(platformAdmins.active, true)));
  if (!a) failLogin(WRONG_CODE);
  await setPlatformSession(a!.id);
  await clearOtpPending("platform");
  await platformAudit(db, { id: a!.id, name: a!.name }, { action: "login", details: { via: "otp", channel: "email" } });
  redirect("/platform");
}

/** "Use a different email": back to the first step. */
export async function cancelPlatformCode() {
  await platformHostOnly();
  await clearOtpPending("platform");
  redirect(PLATFORM_LOGIN);
}

export async function logoutPlatform() {
  await clearSession("platform");
  redirect("/platform/login");
}

export async function createTenantAction(fd: FormData) {
  const admin = await requirePlatformAdmin();
  let id: string | null = null;
  let err = "";
  try {
    id = await createTenant(db, admin, {
      name: str(fd, "name"),
      slug: str(fd, "slug"),
      adminName: str(fd, "adminName"),
      adminEmail: str(fd, "adminEmail"),
      unitName: str(fd, "unitName"),
      features: fd.getAll("features").map(String),
    });
  } catch (e) {
    if (e instanceof UserError) err = e.message;
    else throw e;
  }
  if (err) redirect(withMessage("/platform", "err", err));
  redirect(withMessage(`/platform/tenants/${id}`, "ok", "Company created. The HR Admin signs in with a code sent to their email."));
}

export async function setTenantFeatureAction(fd: FormData) {
  const admin = await requirePlatformAdmin();
  const tenantId = str(fd, "tenantId");
  const mode = str(fd, "mode");
  await runAndRedirect(`/platform/tenants/${tenantId}`, "Switch saved.", async () => {
    if (mode !== "on" && mode !== "off" && mode !== "default") throw new UserError("Pick on, off or default.");
    await setFeatureForTenant(db, admin, tenantId, str(fd, "key"), mode);
  });
}

export async function setTenantStatusAction(fd: FormData) {
  const admin = await requirePlatformAdmin();
  const tenantId = str(fd, "tenantId");
  const status = str(fd, "status") === "suspended" ? "suspended" : "active";
  await runAndRedirect(`/platform/tenants/${tenantId}`, status === "active" ? "Company is active again." : "Company suspended: nobody can sign in.", () =>
    setTenantStatus(db, admin, tenantId, status, str(fd, "reason")),
  );
}

export async function upsertTenantAdminAction(fd: FormData) {
  const admin = await requirePlatformAdmin();
  const tenantId = str(fd, "tenantId");
  await runAndRedirect(`/platform/tenants/${tenantId}`, "HR Admin saved.", () =>
    upsertTenantAdmin(db, admin, tenantId, { email: str(fd, "email"), name: str(fd, "name") }),
  );
}
