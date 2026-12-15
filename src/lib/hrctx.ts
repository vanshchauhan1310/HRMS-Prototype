import { and, eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { employees, type Employee, type User } from "@/db/schema";
import type { Actor } from "./audit";
import { assertUnit, UserError } from "./scope";

/** Everything a write needs to know about who is acting. */
export interface HrCtx {
  tenantId: string;
  user: User;
  /** Units this user may see */
  allowed: string[];
  actor: Actor;
  /** India date, today */
  today: string;
}

/** The employee, if it is in this tenant and in a unit the user may see. */
export async function employeeInScope(db: DbOrTx, ctx: Pick<HrCtx, "tenantId" | "allowed">, employeeId: string): Promise<Employee> {
  const [emp] = await db.select().from(employees).where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, employeeId)));
  if (!emp) throw new UserError("Employee not found.");
  assertUnit(ctx.allowed, emp.unitId);
  return emp;
}
