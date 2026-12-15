import { and, asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { ChevronRight, Crown, Network, UserRoundX, Users } from "lucide-react";
import { db } from "@/db";
import { employees, units } from "@/db/schema";
import { FilterBar, UnitSelect } from "@/components/filters";
import { Avatar, Empty, Flash, Kpi, PageHeader } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { buildOrgTree, type OrgNode } from "@/lib/people";
import { canSeeUnit } from "@/lib/scope";
import { requireHrFeature } from "@/lib/session";

interface P {
  id: string;
  name: string;
  code: string;
  designation: string;
  unitId: string;
  managerId: string | null;
}

function PersonCard({ p, unit, reports, total, outside }: { p: P; unit: string; reports: number; total: number; outside?: string }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 shadow-card transition group-hover/node:border-primary/30">
      <Avatar name={p.name} size={36} />
      <div className="min-w-0 flex-1 leading-tight">
        <Link href={`/employees/${p.id}`} className="link block truncate text-[13.5px] font-semibold text-foreground hover:text-primary">
          {p.name}
        </Link>
        <div className="truncate text-xs text-muted-foreground">
          {p.designation || "—"} · {p.code} · {unit}
        </div>
        {outside ? <div className="mt-0.5 truncate text-[11px] font-medium text-status-info">Reports to {outside}</div> : null}
      </div>
      {reports ? (
        <span className="num shrink-0 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-primary" title={`${reports} direct, ${total} in all`}>
          {reports}
          {total > reports ? <span className="font-normal opacity-70"> / {total}</span> : null}
        </span>
      ) : null}
    </div>
  );
}

function Branch({ node, depth, unitName, outsideName }: { node: OrgNode<P>; depth: number; unitName: Map<string, string>; outsideName: (p: P) => string | undefined }) {
  const p = node.person;
  const card = <PersonCard p={p} unit={unitName.get(p.unitId) ?? ""} reports={node.reports.length} total={node.size} outside={outsideName(p)} />;
  return (
    <li className="group/node relative pl-6 before:absolute before:top-[26px] before:left-0 before:w-5 before:border-t before:border-border-strong/70 first:before:top-[26px]">
      {node.reports.length ? (
        <details open={depth < 2} className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition group-open:rotate-90" />
            {card}
          </summary>
          <ul className="relative ml-2 border-l border-border-strong/70 pl-1">
            {node.reports.map((r) => (
              <Branch key={r.person.id} node={r} depth={depth + 1} unitName={unitName} outsideName={outsideName} />
            ))}
          </ul>
        </details>
      ) : (
        <div className="flex items-center gap-1.5 py-1 pl-[22px]">{card}</div>
      )}
    </li>
  );
}

export default async function OrgChartPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHrFeature("managers");
  const q = await readParams(searchParams);
  if (ctx.units.length === 0) return <Empty>You have no unit yet. Ask an HR Admin.</Empty>;
  const chosen = q("unit");
  const unitIds = chosen && chosen !== "all" && canSeeUnit(ctx.allowed, chosen) ? [chosen] : ctx.allowed;
  const cols = { id: employees.id, name: employees.name, code: employees.code, designation: employees.designation, unitId: employees.unitId, managerId: employees.managerId };
  const people: P[] = await db
    .select(cols)
    .from(employees)
    .where(and(eq(employees.tenantId, ctx.tenantId), inArray(employees.unitId, unitIds), eq(employees.active, true)))
    .orderBy(asc(employees.name));
  // Managers outside the shown units: their name only, so a root can say who it reports to.
  const shown = new Set(people.map((p) => p.id));
  const outsideIds = [...new Set(people.map((p) => p.managerId).filter((m): m is string => !!m && !shown.has(m)))];
  const outside = outsideIds.length
    ? await db
        .select({ id: employees.id, name: employees.name, unit: units.name })
        .from(employees)
        .innerJoin(units, eq(units.id, employees.unitId))
        .where(and(eq(employees.tenantId, ctx.tenantId), inArray(employees.id, outsideIds)))
    : [];
  const outsideById = new Map(outside.map((o) => [o.id, `${o.name} (${o.unit})`]));
  const outsideName = (p: P) => (p.managerId && !shown.has(p.managerId) ? outsideById.get(p.managerId) : undefined);
  const unitName = new Map(ctx.units.map((u) => [u.id, u.name]));

  const tree = buildOrgTree(people, (a, b) => a.name.localeCompare(b.name));
  const leaders = tree.filter((n) => n.reports.length > 0 || outsideName(n.person));
  const loose = tree.filter((n) => n.reports.length === 0 && !outsideName(n.person));
  const managers = new Set(people.map((p) => p.managerId).filter((m): m is string => !!m && shown.has(m)));
  const reportCount = new Map<string, number>();
  for (const p of people) if (p.managerId) reportCount.set(p.managerId, (reportCount.get(p.managerId) ?? 0) + 1);
  const biggest = [...reportCount].filter(([id]) => shown.has(id)).sort((a, b) => b[1] - a[1])[0];
  const biggestName = biggest ? people.find((p) => p.id === biggest[0])?.name : undefined;
  const levels = (n: OrgNode<P>): number => 1 + Math.max(0, ...n.reports.map(levels));
  const depth = Math.max(0, ...tree.map(levels));

  return (
    <>
      <PageHeader
        eyebrow="People"
        title="Org chart"
        subtitle="Who reports to whom. Phone requests go to the reporting manager first. Set a manager on the employee's page, or in bulk with the Excel import."
      />
      <Flash ok={q("ok")} err={q("err")} />
      <FilterBar>
        <UnitSelect units={ctx.units} value={unitIds.length === 1 ? unitIds[0] : "all"} allowAll />
      </FilterBar>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="People" value={people.length} icon={Users} tone="primary" hint={`${depth} level${depth === 1 ? "" : "s"} deep`} />
        <Kpi label="Managers" value={managers.size} icon={Crown} tone="teal" hint="With at least one direct report" />
        <Kpi label="Biggest team" value={biggest?.[1] ?? 0} icon={Network} tone="progress" hint={biggestName ? `Reports to ${biggestName}` : "No teams yet"} />
        <Kpi label="No manager set" value={loose.length} icon={UserRoundX} tone={loose.length ? "warning" : "success"} hint={loose.length ? "Their requests go to HR" : "Everyone has a manager"} />
      </div>
      {people.length === 0 ? (
        <Empty>No active employees here.</Empty>
      ) : (
        <div className="grid gap-5 xl:grid-cols-3">
          <section className="card rise p-4 xl:col-span-2">
            <h2 className="mb-3 flex items-center gap-2 text-[14.5px] font-semibold">
              <span className="grid size-7 place-items-center rounded-lg bg-primary-soft text-primary">
                <Network aria-hidden className="size-4" />
              </span>
              Reporting lines
            </h2>
            {leaders.length === 0 ? (
              <Empty>No reporting managers set yet.</Empty>
            ) : (
              <ul className="-ml-6 space-y-1" aria-label="Org chart">
                {leaders.map((n) => (
                  <Branch key={n.person.id} node={n} depth={0} unitName={unitName} outsideName={outsideName} />
                ))}
              </ul>
            )}
          </section>
          <section className="card rise h-fit p-4">
            <h2 className="mb-1 flex items-center gap-2 text-[14.5px] font-semibold">
              <span className="grid size-7 place-items-center rounded-lg bg-status-warning-soft text-status-warning">
                <UserRoundX aria-hidden className="size-4" />
              </span>
              No reporting manager
            </h2>
            <p className="mb-3 text-xs text-muted-foreground">Nobody reports to them and they report to nobody. Their requests go straight to HR.</p>
            {loose.length === 0 ? (
              <p className="text-sm text-status-success">Everyone is in the chart.</p>
            ) : (
              <ul className="divide-y divide-border">
                {loose.map((n) => (
                  <li key={n.person.id}>
                    <Link href={`/employees/${n.person.id}`} className="flex items-center gap-2.5 py-2 text-sm transition hover:text-primary">
                      <Avatar name={n.person.name} size={28} />
                      <span className="min-w-0 flex-1 truncate font-medium">{n.person.name}</span>
                      <span className="text-xs text-muted-foreground">{unitName.get(n.person.unitId)}</span>
                      <ChevronRight aria-hidden className="size-4 text-muted-foreground/60" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}
