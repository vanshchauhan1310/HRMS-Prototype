import { asc, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { Building2, ChevronRight, Plus, ToggleRight, Users, Ban } from "lucide-react";
import { createTenantAction } from "@/app/actions/platform";
import { db } from "@/db";
import { employees, entitlements, tenants } from "@/db/schema";
import { Avatar, Badge, Card, Field, Flash, Kpi, PageHeader } from "@/components/ui";
import { FEATURES, resolveFeatures } from "@/lib/features";
import { readParams, type SearchParams } from "@/lib/params";

export default async function PlatformHome({ searchParams }: { searchParams: SearchParams }) {
  const q = await readParams(searchParams);
  const list = await db.select().from(tenants).orderBy(asc(tenants.name));
  const counts = await db
    .select({ tenantId: employees.tenantId, n: sql<number>`count(*) filter (where ${employees.active})::int` })
    .from(employees)
    .groupBy(employees.tenantId);
  const count = new Map(counts.map((c) => [c.tenantId, c.n]));
  const ents = await db.select().from(entitlements);
  const featuresOf = (id: string) => resolveFeatures(new Map(ents.filter((e) => e.tenantId === id).map((e) => [e.key, e])));

  return (
    <>
      <PageHeader eyebrow="Platform" title="Companies" subtitle="Each company is a tenant with its own data, switches and web address. Only ROQIT staff change switches, here." />
      <Flash ok={q("ok")} err={q("err")} />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Companies" value={list.length} icon={Building2} tone="primary" />
        <Kpi label="Active" value={list.filter((t) => t.status === "active").length} icon={ToggleRight} tone="success" />
        <Kpi label="Suspended" value={list.filter((t) => t.status !== "active").length} icon={Ban} tone={list.some((t) => t.status !== "active") ? "danger" : "neutral"} />
        <Kpi label="Employees" value={[...count.values()].reduce((a, b) => a + b, 0)} icon={Users} tone="info" hint="active, all companies" />
      </div>
      <div className="card rise mb-6 overflow-x-auto p-2">
        <table className="table">
          <thead>
            <tr>
              <th>Company</th>
              <th>Web name</th>
              <th>Status</th>
              <th className="text-right">Employees</th>
              <th>Switched on</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((t) => {
              const f = featuresOf(t.id);
              return (
                <tr key={t.id}>
                  <td>
                    <span className="flex items-center gap-2.5">
                      <Avatar name={t.name} size={32} square />
                      <Link className="link text-foreground" href={`/platform/tenants/${t.id}`}>
                        {t.name}
                      </Link>
                    </span>
                  </td>
                  <td className="font-mono text-xs text-muted-foreground">{t.slug}</td>
                  <td>
                    <Badge tone={t.status === "active" ? "success" : "danger"}>
                      <span className={`size-1.5 rounded-full ${t.status === "active" ? "bg-status-success" : "bg-status-danger"}`} />
                      {t.status}
                    </Badge>
                  </td>
                  <td className="num text-right font-medium">{count.get(t.id) ?? 0}</td>
                  <td className="max-w-md">
                    <div className="flex items-center gap-2">
                      <span className="num shrink-0 text-xs font-semibold">
                        {FEATURES.filter((x) => f[x.key]).length}/{FEATURES.length}
                      </span>
                      <span className="flex gap-0.5" aria-hidden>
                        {FEATURES.map((x) => (
                          <span key={x.key} className={`h-3.5 w-1.5 rounded-sm ${f[x.key] ? "bg-status-success" : "bg-muted"}`} />
                        ))}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      {FEATURES.filter((x) => f[x.key])
                        .map((x) => x.name)
                        .join(", ") || "—"}
                    </div>
                  </td>
                  <td className="w-8 text-right">
                    <ChevronRight aria-hidden className="size-4 text-muted-foreground/60" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Card title="Add a company" icon={Plus} subtitle="A new tenant with its own address, first unit and HR Admin">
        <form action={createTenantAction} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Company name">
              <input name="name" required maxLength={80} placeholder="e.g. Ardee Engineering" className="input" />
            </Field>
            <Field label="Web name (in the address)">
              <input name="slug" required maxLength={40} pattern="[a-z0-9][a-z0-9-]*[a-z0-9]" placeholder="ardee-engineering" className="input font-mono" />
            </Field>
            <Field label="First unit">
              <input name="unitName" required maxLength={60} defaultValue="Head office" className="input" />
            </Field>
            <Field label="HR Admin's name">
              <input name="adminName" required maxLength={80} className="input" />
            </Field>
            <Field label="HR Admin's email">
              <input name="adminEmail" type="email" required className="input" />
            </Field>
            <Field label="HR Admin's first password">
              <input name="adminPassword" type="text" autoComplete="off" required minLength={6} className="input" />
            </Field>
          </div>
          <fieldset>
            <legend className="label">Switched on from the start</legend>
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              {FEATURES.map((f) => (
                <label
                  key={f.key}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-card p-3 transition hover:border-border-strong has-[:checked]:border-primary/40 has-[:checked]:bg-primary-soft/50"
                >
                  <input type="checkbox" name="features" value={f.key} defaultChecked={f.defaultEnabled} className="mt-0.5" />
                  <span>
                    <span className="font-semibold">{f.name}</span>
                    <span className="block text-xs text-muted-foreground">{f.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <p className="text-xs text-muted-foreground">
            The company starts with the categories Regular, Contractual and OT, leave types PL / CL / SL, and common document types. Their HR Admin can change all of
            these.
          </p>
          <button className="btn-primary">
            <Plus aria-hidden className="size-4" />
            Create company
          </button>
        </form>
      </Card>
    </>
  );
}
