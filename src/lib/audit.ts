import type { DbOrTx } from "@/db";
import { auditLog } from "@/db/schema";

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
