import { and, asc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import Link from "next/link";
import { FileSpreadsheet, Fingerprint, ScanFace, UserPlus, Users } from "lucide-react";
import { db } from "@/db";
import { employees } from "@/db/schema";
import { AutoSelect } from "@/components/client";
import { FilterBar, UnitSelect } from "@/components/filters";
import { Badge, Empty, Flash, PageHeader, Person } from "@/components/ui";
import { hasUsableMobile } from "@/lib/otp";
import { readParams, type SearchParams } from "@/lib/params";
import { canSeeUnit } from "@/lib/scope";
import { requireHr } from "@/lib/session";

export default async function EmployeesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  const unit = q("unit");
  const unitIds = unit && unit !== "all" && canSeeUnit(ctx.allowed, unit) ? [unit] : ctx.allowed;
  const cat = q("cat") ?? "all";
  const status = q("status") ?? "active";
  const text = (q("q") ?? "").trim();
  // "Missing mobile" (REQ-003 #13): only with the phone app on, since that is what the mobile is for.
  const missingMobile = ctx.features["employee-app"] && q("mobile") === "missing";

  const where: SQL[] = [eq(employees.tenantId, ctx.tenantId)];
  if (unitIds.length) where.push(inArray(employees.unitId, unitIds));
  if (ctx.categoryById.has(cat)) where.push(eq(employees.categoryId, cat));
  if (status !== "all") where.push(eq(employees.active, status === "active"));
  if (text) {
    const like = `%${text.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(employees.name, like), ilike(employees.code, like), ilike(employees.mobile, like))!);
  }
  const query = db.select().from(employees).where(and(...where)).orderBy(asc(employees.code));
  // normaliseMobile decides what is usable, so this filter runs here, before the row limit.
  const rows = !unitIds.length ? [] : missingMobile ? (await query).filter((e) => !hasUsableMobile(e.mobile)).slice(0, 1000) : await query.limit(1000);
  const unitById = new Map(ctx.units.map((u) => [u.id, u]));

  return (
    <>
      <PageHeader
        title="Employees"
        subtitle={`${rows.length} ${rows.length === 1 ? "person" : "people"} shown${text ? ` for “${text}”` : ""}`}
        actions={
          <>
            <Link className="btn" href="/employees/import">
              <FileSpreadsheet aria-hidden className="size-4" />
              Import from Excel
            </Link>
            <Link className="btn-primary" href="/employees/new">
              <UserPlus aria-hidden className="size-4" />
              Add employee
            </Link>
          </>
        }
      />
      <Flash ok={q("ok")} err={q("err")} />
      <FilterBar>
        <label className="block min-w-64 flex-1">
          <span className="label">Search</span>
          <input name="q" defaultValue={text} placeholder="Name, ID or mobile" className="input" />
        </label>
        <UnitSelect units={ctx.units} value={unitIds.length === 1 ? unitIds[0] : "all"} allowAll />
        <label className="block">
          <span className="label">Category</span>
          <AutoSelect name="cat" defaultValue={cat} className="input">
            <option value="all">All</option>
            {ctx.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </AutoSelect>
        </label>
        <label className="block">
          <span className="label">Status</span>
          <AutoSelect name="status" defaultValue={status} className="input">
            <option value="active">Active</option>
            <option value="left">Left</option>
            <option value="all">All</option>
          </AutoSelect>
        </label>
        {ctx.features["employee-app"] ? (
          <label className="block">
            <span className="label">Mobile</span>
            <AutoSelect name="mobile" defaultValue={missingMobile ? "missing" : "any"} className="input">
              <option value="any">Any</option>
              <option value="missing">Missing mobile</option>
            </AutoSelect>
          </label>
        ) : null}
      </FilterBar>
      <div className="card rise overflow-x-auto p-2">
        {rows.length === 0 ? (
          <div className="p-3">
            <Empty icon={Users}>No employees match.</Empty>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Unit</th>
                <th>Category</th>
                <th>Department</th>
                <th>Designation</th>
                <th>Mobile</th>
                <th>Check-in</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className={e.active ? "" : "opacity-60"}>
                  <td>
                    <Person name={e.name} code={e.code} sub={e.active ? undefined : "left"} href={`/employees/${e.id}`} />
                  </td>
                  <td>
                    <div className="font-medium">{unitById.get(e.unitId)?.name}</div>
                    <div className="text-xs text-muted-foreground">{unitById.get(e.unitId)?.location}</div>
                  </td>
                  <td>
                    <span className="chip">{ctx.categoryById.get(e.categoryId)?.name}</span>
                  </td>
                  <td>{e.department}</td>
                  <td className="text-muted-foreground">{e.designation}</td>
                  <td className="num text-muted-foreground">{e.mobile}</td>
                  <td>
                    {e.phoneCheckin && ctx.features["employee-app.checkin"] ? (
                      <Badge tone="primary">
                        <Fingerprint aria-hidden className="size-3" />
                        Phone
                      </Badge>
                    ) : (
                      <Badge tone="neutral">
                        <ScanFace aria-hidden className="size-3" />
                        Face device
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
