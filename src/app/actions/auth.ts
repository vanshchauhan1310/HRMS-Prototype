"use server";

import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { employees, users } from "@/db/schema";
import { audit } from "@/lib/audit";
import { verifyPassword } from "@/lib/password";
import { clearSession, currentTenant, setSession, tenantConfig } from "@/lib/session";

const fail = (path: string, msg: string) => redirect(`${path}?err=${encodeURIComponent(msg)}`);

export async function loginHr(fd: FormData) {
  const tenant = await currentTenant();
  if (tenant.status !== "active") fail("/login", "This company's HRMS is suspended. Contact ROQIT.");
  const email = String(fd.get("email") ?? "").trim().toLowerCase();
  const password = String(fd.get("password") ?? "");
  const [user] = await db.select().from(users).where(and(eq(users.tenantId, tenant.id), eq(users.email, email), eq(users.active, true)));
  if (!user || !verifyPassword(password, user.passwordHash)) fail("/login", "Wrong email or password.");
  await setSession("hr", user!.id, tenant.id);
  await audit(db, tenant.id, { kind: "user", id: user!.id, name: user!.name }, { action: "login", entity: "user", entityId: user!.id, details: { via: "password" } });
  redirect("/");
}

export async function logoutHr() {
  await clearSession("hr");
  redirect("/login");
}

export async function loginEmployee(fd: FormData) {
  const tenant = await currentTenant();
  if (tenant.status !== "active") fail("/m/login", "This company's HRMS is suspended.");
  if (!(await tenantConfig(tenant.id)).features["employee-app"]) fail("/m/login", "The employee app is not on for your company. Ask HR.");
  const code = String(fd.get("code") ?? "").trim();
  const password = String(fd.get("password") ?? "");
  const [emp] = await db
    .select()
    .from(employees)
    .where(and(eq(employees.tenantId, tenant.id), eq(employees.code, code), eq(employees.active, true)));
  if (!emp || !verifyPassword(password, emp.passwordHash)) fail("/m/login", "Wrong Employee ID or password. HR can reset it.");
  await setSession("emp", emp!.id, tenant.id);
  await audit(db, tenant.id, { kind: "employee", id: emp!.id, name: emp!.name }, { action: "login", entity: "employee", entityId: emp!.id, employeeId: emp!.id, details: { via: "phone" } });
  redirect("/m");
}

export async function logoutEmployee() {
  await clearSession("emp");
  redirect("/m/login");
}
