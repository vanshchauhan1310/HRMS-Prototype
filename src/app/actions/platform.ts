"use server";

import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { platformAdmins } from "@/db/schema";
import { runAndRedirect, withMessage } from "@/lib/flash";
import { verifyPassword } from "@/lib/password";
import { createTenant, setFeatureForTenant, setTenantStatus, upsertTenantAdmin } from "@/lib/platform";
import { UserError } from "@/lib/scope";
import { isPlatformHost, requestHost } from "@/lib/tenant-host";
import { clearSession, requirePlatformAdmin, setPlatformSession } from "@/lib/session";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export async function loginPlatform(fd: FormData) {
  if (!isPlatformHost(requestHost(await headers()))) redirect("/login");
  const email = str(fd, "email").toLowerCase();
  const [a] = await db.select().from(platformAdmins).where(and(eq(platformAdmins.email, email), eq(platformAdmins.active, true)));
  if (!a || !verifyPassword(String(fd.get("password") ?? ""), a.passwordHash)) redirect(withMessage("/platform/login", "err", "Wrong email or password."));
  await setPlatformSession(a!.id);
  redirect("/platform");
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
      adminPassword: String(fd.get("adminPassword") ?? ""),
      unitName: str(fd, "unitName"),
      features: fd.getAll("features").map(String),
    });
  } catch (e) {
    if (e instanceof UserError) err = e.message;
    else throw e;
  }
  if (err) redirect(withMessage("/platform", "err", err));
  redirect(withMessage(`/platform/tenants/${id}`, "ok", "Company created. Give the HR Admin their email and password."));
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
    upsertTenantAdmin(db, admin, tenantId, { email: str(fd, "email"), name: str(fd, "name"), password: String(fd.get("password") ?? "") }),
  );
}
