import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { shifts } from "@/db/schema";
import { EmployeeForm } from "@/components/employee-form";
import { Card, Flash, PageHeader } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { managerChoices } from "@/lib/people";
import { requireHr } from "@/lib/session";

export default async function NewEmployeePage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  const shiftRows = ctx.allowed.length
    ? await db.select().from(shifts).where(and(eq(shifts.tenantId, ctx.tenantId), inArray(shifts.unitId, ctx.allowed)))
    : [];
  return (
    <>
      <PageHeader title="Add employee" subtitle="Employee ID, name, department, designation, unit, mobile and category, plus joining date." />
      <Flash ok={q("ok")} err={q("err")} />
      <Card>
        <EmployeeForm
          units={ctx.units}
          shifts={shiftRows}
          categories={ctx.categories}
          phoneCheckin={ctx.features["employee-app.checkin"]}
          managers={ctx.features.managers ? await managerChoices(db, ctx.tenantId) : undefined}
        />
      </Card>
    </>
  );
}
