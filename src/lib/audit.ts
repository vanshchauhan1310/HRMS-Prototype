import type { DbOrTx } from "@/db";
import { auditLog, platformAudit as platformAuditTable } from "@/db/schema";

export interface Actor {
  kind: "user" | "employee" | "platform" | "device" | "system";
  id: string | null;
  name: string;
}

export const SYSTEM: Actor = { kind: "system", id: null, name: "System" };

export async function audit(
  db: DbOrTx,
  tenantId: string,
  actor: Actor,
  e: {
    action: string;
    entity: string;
    entityId?: string | null;
    employeeId?: string | null;
    date?: string | null;
    details?: Record<string, unknown>;
    reason?: string | null;
  },
): Promise<void> {
  await db.insert(auditLog).values({
    tenantId,
    actorKind: actor.kind,
    actorId: actor.id,
    actorName: actor.name,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    employeeId: e.employeeId ?? null,
    date: e.date ?? null,
    details: e.details ?? {},
    reason: e.reason ?? null,
  });
}

/** What platform staff do outside any tenant (REQ-004: console sign-ins) goes to platform_audit, which has no tenant. */
export async function platformAudit(
  db: DbOrTx,
  actor: Pick<Actor, "id" | "name">,
  e: { action: string; details?: Record<string, unknown> },
): Promise<void> {
  await db.insert(platformAuditTable).values({ actorId: actor.id, actorName: actor.name, action: e.action, details: e.details ?? {} });
}
