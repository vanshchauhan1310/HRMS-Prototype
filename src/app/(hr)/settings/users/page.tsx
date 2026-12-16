import { asc, eq } from "drizzle-orm";
import { saveUserAction } from "@/app/actions/hr";
import { db } from "@/db";
import { employees, users, type Unit, type User } from "@/db/schema";
import { Card, Field, Flash, PageHeader } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";

function UserFields({ u, units, employeeCode }: { u?: User; units: Unit[]; employeeCode?: string | null }) {
  return (
    <div className="grid gap-3 sm:grid-cols-6">
      <Field label="Name">
        <input name="name" defaultValue={u?.name} required className="input" />
      </Field>
      <Field label="Email (same as in ROQIT)" className="sm:col-span-2">
        <input name="email" type="email" defaultValue={u?.email} required className="input" />
      </Field>
      <Field label="Mobile (optional, for SMS codes)">
        <input name="mobile" type="tel" inputMode="tel" autoComplete="off" defaultValue={u?.mobile} placeholder="98xxxxxxxx" className="input" />
      </Field>
      <Field label="Role">
        <select name="role" defaultValue={u?.role ?? "unit_hr"} className="input">
          <option value="hr_admin">HR Admin (all units)</option>
          <option value="unit_hr">Unit HR (one unit)</option>
        </select>
      </Field>
      <Field label="Unit (Unit HR)">
        <select name="unitId" defaultValue={u?.unitId ?? ""} className="input">
          <option value="">—</option>
          {units.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Employee record (optional)" hint="Their own Employee ID, so they can't approve or change their own record. Blank: no link.">
        <input name="employeeCode" defaultValue={employeeCode ?? ""} maxLength={20} placeholder="e.g. AE1004" className="input" />
      </Field>
    </div>
  );
}

export default async function UsersPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  const q = await readParams(searchParams);
  // One query: each user with their linked employee record (REQ-010)
  const rows = await db
    .select({ u: users, empCode: employees.code, empName: employees.name, empActive: employees.active })
    .from(users)
    .leftJoin(employees, eq(employees.id, users.employeeId))
    .where(eq(users.tenantId, ctx.tenantId))
    .orderBy(asc(users.name));
  return (
    <>
      <PageHeader
        title="HR users"
        subtitle="People who can sign in to HRMS with a code sent to their work email or mobile. With the ROQIT sign-in switch on, their ROQIT email must match."
      />
      <Flash ok={q("ok")} err={q("err")} />
      <div className="space-y-4">
        {rows.map(({ u, empCode, empName, empActive }) => (
          <Card
            key={u.id}
            title={`${u.name}${u.active ? "" : " (disabled)"}`}
            subtitle={empCode ? `Employee record: ${empCode} · ${empName}${empActive ? "" : " (inactive)"}` : "No employee record linked"}
          >
            <form action={saveUserAction} className="space-y-3">
              <input type="hidden" name="id" value={u.id} />
              <UserFields u={u} units={ctx.units} employeeCode={empCode} />
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="active" defaultChecked={u.active} /> Active
                </label>
                <button className="btn-primary">Save</button>
              </div>
            </form>
          </Card>
        ))}
        <Card title="Add an HR user">
          <form action={saveUserAction} className="space-y-3">
            <UserFields units={ctx.units} />
            <input type="hidden" name="active" value="on" />
            <button className="btn-primary">Add user</button>
          </form>
        </Card>
      </div>
    </>
  );
}
