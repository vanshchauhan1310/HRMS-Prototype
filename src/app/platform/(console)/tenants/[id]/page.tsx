import { and, desc, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { ArrowLeft, ExternalLink, History, PauseCircle, PlayCircle, ToggleRight, UserCog } from "lucide-react";
import { notFound } from "next/navigation";
import { setTenantFeatureAction, setTenantStatusAction, upsertTenantAdminAction } from "@/app/actions/platform";
import { db } from "@/db";
import { auditLog, employees, tenants, units, users } from "@/db/schema";
import { Avatar, Badge, Card, Field, Flash } from "@/components/ui";
import { FEATURES, keyChain, loadEntitlementRows, resolveFeatures } from "@/lib/features";
import { readParams, type SearchParams } from "@/lib/params";

const when = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

export default async function TenantPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const q = await readParams(searchParams);
  const [t] = await db.select().from(tenants).where(eq(tenants.id, id));
  if (!t) notFound();
  const rows = await loadEntitlementRows(db, t.id);
  const f = resolveFeatures(rows);
  const [{ n: empCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(employees).where(and(eq(employees.tenantId, t.id), eq(employees.active, true)));
  const [{ n: unitCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(units).where(eq(units.tenantId, t.id));
  const admins = await db.select().from(users).where(and(eq(users.tenantId, t.id), eq(users.role, "hr_admin")));
  const log = await db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, t.id), eq(auditLog.actorKind, "platform")))
    .orderBy(desc(auditLog.at))
    .limit(15);
  const address = `http://${t.slug}.localhost:3100`;

  return (
    <>
      <Link href="/platform" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4" />
        All companies
      </Link>
      <div className="rise mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={t.name} size={56} square />
          <div className="min-w-0">
            <h1 className="truncate text-[1.6rem] leading-tight font-semibold tracking-[-0.02em]">{t.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
              <span className="font-mono">{t.slug}</span> · {empCount} employees · {unitCount} units ·
              <Badge tone={t.status === "active" ? "success" : "danger"}>
                <span className={`size-1.5 rounded-full ${t.status === "active" ? "bg-status-success" : "bg-status-danger"}`} />
                {t.status}
              </Badge>
            </div>
          </div>
        </div>
        <a className="btn" href={address} target="_blank" rel="noreferrer">
          <ExternalLink aria-hidden className="size-4" />
          Open {address.replace("http://", "")}
        </a>
      </div>
      <Flash ok={q("ok")} err={q("err")} />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card
          title="Switches"
          icon={ToggleRight}
          subtitle="Only ROQIT changes these. The company sees them read-only."
          className="lg:col-span-2"
          actions={
            <span className="num text-xs font-semibold text-muted-foreground">
              {FEATURES.filter((x) => f[x.key]).length}/{FEATURES.length} on
            </span>
          }
        >
          <ul className="-my-2 divide-y divide-border">
            {FEATURES.map((x) => {
              const row = rows.get(x.key);
              const blocked = keyChain(x.key)
                .slice(0, -1)
                .find((k) => !f[k as keyof typeof f]);
              return (
                <li key={x.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex max-w-md min-w-0 items-start gap-3">
                    <span className={`mt-1.5 size-2 shrink-0 rounded-full ${f[x.key] ? "bg-status-success shadow-[0_0_0_3px_oklch(0.62_0.15_150/0.18)]" : "bg-status-neutral/50"}`} />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">
                        {x.name} <span className="font-mono text-[11px] font-normal text-muted-foreground">{x.key}</span>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {f[x.key] ? "On" : "Off"} · {row ? `set ${row.enabled ? "on" : "off"} for this company` : `default (${x.defaultEnabled ? "on" : "off"})`}
                        {blocked ? <span className="text-status-warning">{` · needs ${blocked} first`}</span> : null}
                      </div>
                    </div>
                  </div>
                  <div className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5">
                    {(["on", "off", "default"] as const).map((mode) => {
                      const current = (mode === "default" && !row) || (row && mode === (row.enabled ? "on" : "off"));
                      const tone = mode === "on" ? "text-status-success" : mode === "off" ? "text-status-danger" : "text-foreground";
                      return (
                        <form key={mode} action={setTenantFeatureAction}>
                          <input type="hidden" name="tenantId" value={t.id} />
                          <input type="hidden" name="key" value={x.key} />
                          <input type="hidden" name="mode" value={mode} />
                          <button
                            className={`h-7 rounded-md px-2.5 text-xs font-semibold transition ${current ? `bg-card shadow-card ring-1 ring-border ${tone}` : "text-muted-foreground hover:text-foreground"}`}
                            aria-label={`${x.name}: ${mode}`}
                            aria-pressed={current ? "true" : "false"}
                          >
                            {mode === "default" ? "Default" : mode === "on" ? "On" : "Off"}
                          </button>
                        </form>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
        <div className="space-y-5">
          <Card title="HR Admins" icon={UserCog}>
            <ul className="mb-4 space-y-2.5 text-sm">
              {admins.map((a) => (
                <li key={a.id} className="flex items-center gap-2.5">
                  <Avatar name={a.name} size={30} />
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate font-medium">
                      {a.name}
                      {a.active ? "" : " (inactive)"}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{a.email}</span>
                  </span>
                </li>
              ))}
            </ul>
            <form action={upsertTenantAdminAction} className="space-y-3 border-t border-border pt-4">
              <input type="hidden" name="tenantId" value={t.id} />
              <Field label="Email (existing = reset password)">
                <input name="email" type="email" required className="input" />
              </Field>
              <Field label="Name (for a new one)">
                <input name="name" className="input" />
              </Field>
              <Field label="Password">
                <input name="password" type="text" autoComplete="off" required minLength={6} className="input" />
              </Field>
              <button className="btn">Save HR Admin</button>
            </form>
          </Card>
          <Card title={t.status === "active" ? "Suspend" : "Make active again"} icon={t.status === "active" ? PauseCircle : PlayCircle}>
            <form action={setTenantStatusAction} className="space-y-3">
              <input type="hidden" name="tenantId" value={t.id} />
              <input type="hidden" name="status" value={t.status === "active" ? "suspended" : "active"} />
              <Field label="Reason">
                <input name="reason" required minLength={3} className="input" />
              </Field>
              <button className={`${t.status === "active" ? "btn-danger" : "btn-primary"} w-full`}>{t.status === "active" ? "Suspend: nobody can sign in" : "Make active"}</button>
            </form>
          </Card>
          <Card title="Changes by ROQIT" icon={History}>
            {log.length === 0 ? (
              <p className="text-xs text-muted-foreground">None.</p>
            ) : (
              <ul className="relative ml-1.5 space-y-3 border-l border-border pl-4 text-xs">
                {log.map((l) => (
                  <li key={l.id} className="relative">
                    <span className="absolute top-1 -left-[21px] size-2.5 rounded-full border-2 border-card bg-primary/70 ring-1 ring-primary/30" />
                    <span className="font-semibold">{l.action}</span> {l.entityId && l.entity === "feature" ? <span className="font-mono">{l.entityId}</span> : null} · {l.actorName} · {when(l.at)}
                    {l.reason ? <div className="text-muted-foreground">“{l.reason}”</div> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
