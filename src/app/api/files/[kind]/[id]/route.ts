// Opens a document or payslip file. Allowed for:
//   - HR of the employee's unit (HR Admin: any unit), with the feature on;
//   - the employee themself, on the phone: only current files, with the switch AND their category allowing it
//     (documents: also the document type must be visible to employees).
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { documentTypes, documents, employees, payslips } from "@/db/schema";
import { canSeeUnit } from "@/lib/scope";
import { getEmployee, getHr } from "@/lib/session";
import { readStored, safeName } from "@/lib/storage";

export const dynamic = "force-dynamic";

const refuse = (status: number) => new Response(status === 404 ? "Not found" : "Not allowed", { status, headers: { "Cache-Control": "no-store" } });

export async function GET(req: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || (kind !== "doc" && kind !== "payslip")) return refuse(404);
  const download = new URL(req.url).searchParams.get("download") === "1";
  const hr = await getHr();
  const emp = hr ? null : await getEmployee();
  if (!hr && !emp) return refuse(403);
  const tenantId = hr?.tenantId ?? emp!.tenant.id;

  let file: { key: string; name: string; mime: string; employeeId: string } | null = null;
  if (kind === "doc") {
    const [d] = await db
      .select({ d: documents, visible: documentTypes.employeeVisible })
      .from(documents)
      .innerJoin(documentTypes, eq(documentTypes.id, documents.typeId))
      .where(and(eq(documents.tenantId, tenantId), eq(documents.id, id)));
    if (!d || d.d.deletedAt) return refuse(404);
    if (hr && !hr.features.documents) return refuse(404);
    if (emp && (!emp.can.documents || !d.visible || d.d.replacedAt || d.d.employeeId !== emp.employee.id)) return refuse(403);
    file = { key: d.d.storageKey, name: d.d.fileName, mime: d.d.mime, employeeId: d.d.employeeId };
  } else {
    const [p] = await db.select().from(payslips).where(and(eq(payslips.tenantId, tenantId), eq(payslips.id, id)));
    if (!p) return refuse(404);
    if (hr && !hr.features.payslips) return refuse(404);
    if (emp && (!emp.can.payslips || p.replacedAt || p.employeeId !== emp.employee.id)) return refuse(403);
    file = { key: p.storageKey, name: p.fileName, mime: "application/pdf", employeeId: p.employeeId };
  }
  if (hr) {
    const [e] = await db.select({ unitId: employees.unitId }).from(employees).where(and(eq(employees.tenantId, tenantId), eq(employees.id, file.employeeId)));
    if (!e || !canSeeUnit(hr.allowed, e.unitId)) return refuse(403);
  }
  const bytes = await readStored(file.key);
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": file.mime,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${safeName(file.name)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
