// ROQIT header button → HRMS, without a second sign-in (plan section 6).
// GET /api/sso?token=…  The token is made by roqit-api, valid 60 s, usable once.
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { ssoNonces, users } from "@/db/schema";
import { audit } from "@/lib/audit";
import { currentTenant, setSession, tenantConfig } from "@/lib/session";
import { secretFromEnv } from "@/lib/signed";
import { checkSsoToken } from "@/lib/sso";

export async function GET(req: Request) {
  const url = new URL(req.url);
  // Relative redirects: behind next start the request URL's host is 0.0.0.0, not the host the browser used.
  const to = (path: string) => new Response(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store" } });
  const back = (reason: string) => to(`/login?sso=${reason}`);
  const tenant = await currentTenant();
  // Only for tenants with the ROQIT sign-in switch on, like the header button itself.
  if (tenant.status !== "active" || !(await tenantConfig(tenant.id)).features.sso) return back("off");
  const token = url.searchParams.get("token") ?? "";
  const check = checkSsoToken(token, secretFromEnv("SSO_SECRET"), tenant.slug);
  if (!check.ok) return back(check.reason === "expired" ? "expired" : "invalid");

  const used = await db.insert(ssoNonces).values({ nonce: check.payload.nonce }).onConflictDoNothing().returning();
  if (used.length === 0) return back("used");

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.tenantId, tenant.id), eq(users.email, check.payload.email), eq(users.active, true)));
  if (!user) return back("no-access");

  await setSession("hr", user.id, tenant.id);
  await audit(db, tenant.id, { kind: "user", id: user.id, name: user.name }, { action: "login", entity: "user", entityId: user.id, details: { via: "roqit-sso" } });
  return to("/");
}
