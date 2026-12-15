import { asc, eq } from "drizzle-orm";
import { saveUserAction, setUserPasswordAction } from "@/app/actions/hr";
import { db } from "@/db";
import { users, type Unit, type User } from "@/db/schema";
import { Card, Field, Flash, PageHeader } from "@/components/ui";
import { MIN_PASSWORD_LENGTH } from "@/lib/password";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";

function UserFields({ u, units }: { u?: User; units: Unit[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-5">
      <Field label="Name">
        <input name="name" defaultValue={u?.name} required className="input" />
      </Field>
      <Field label="Email (same as in ROQIT)" className="sm:col-span-2">
        <input name="email" type="email" defaultValue={u?.email} required className="input" />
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
    </div>
  );
}

export default async function UsersPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  const q = await readParams(searchParams);
  const rows = await db.select().from(users).where(eq(users.tenantId, ctx.tenantId)).orderBy(asc(users.name));
  return (
    <>
      <PageHeader
        title="HR users"
        subtitle="People who open HRMS from the ROQIT header button. Their ROQIT email must match. A password here is only for signing in without ROQIT."
      />
      <Flash ok={q("ok")} err={q("err")} />
      <div className="space-y-4">
        {rows.map((u) => (
          <Card key={u.id} title={`${u.name}${u.active ? "" : " (disabled)"}`}>
            <form action={saveUserAction} className="space-y-3">
              <input type="hidden" name="id" value={u.id} />
              <UserFields u={u} units={ctx.units} />
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="active" defaultChecked={u.active} /> Active
                </label>
                <button className="btn-primary">Save</button>
              </div>
            </form>
            <form action={setUserPasswordAction} className="mt-3 flex items-end gap-2 border-t border-border pt-3">
              <input type="hidden" name="id" value={u.id} />
              <Field label="New password">
                <input name="password" type="text" autoComplete="off" required minLength={MIN_PASSWORD_LENGTH} className="input w-56" />
              </Field>
              <button className="btn">Set password</button>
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
