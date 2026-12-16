import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { ChevronRight, FileText, FolderLock } from "lucide-react";
import { db } from "@/db";
import { documentTypes, documents } from "@/db/schema";
import { PhoneHeader } from "@/components/phone";
import { requireEmployee } from "@/lib/session";

export default async function MyDocuments() {
  const { employee: emp, tenant, can } = await requireEmployee();
  if (!can.documents) notFound();
  const list = await db
    .select({ d: documents, type: documentTypes.name })
    .from(documents)
    .innerJoin(documentTypes, eq(documentTypes.id, documents.typeId))
    .where(
      and(
        eq(documents.tenantId, tenant.id),
        eq(documents.employeeId, emp.id),
        isNull(documents.replacedAt),
        isNull(documents.deletedAt),
        eq(documentTypes.employeeVisible, true),
      ),
    )
    .orderBy(asc(documentTypes.sort), desc(documents.uploadedAt));
  return (
    <main className="px-4 pt-5 pb-4">
      <PhoneHeader title="My documents" sub="Kept by HR. To change one, give the new copy to HR." />
      {list.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
          <FolderLock aria-hidden className="size-6" />
          No documents yet.
        </div>
      ) : (
        <ul className="card rise divide-y divide-border">
          {list.map(({ d, type }) => (
            <li key={d.id}>
              <a href={`/api/files/doc/${d.id}`} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-muted/50 active:bg-muted">
                <span className="flex min-w-0 items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-teal-soft text-teal">
                  <FileText aria-hidden className="size-[18px]" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{d.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {type} · {d.uploadedAt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" })}
                  </span>
                </span>
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
