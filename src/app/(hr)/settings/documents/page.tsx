import { asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { saveDocumentTypeAction } from "@/app/actions/config";
import { db } from "@/db";
import { documentTypes } from "@/db/schema";
import { Card, Flash, PageHeader } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";

export default async function DocumentTypesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  if (!ctx.features.documents) notFound();
  const q = await readParams(searchParams);
  const types = await db.select().from(documentTypes).where(eq(documentTypes.tenantId, ctx.tenantId)).orderBy(asc(documentTypes.sort), asc(documentTypes.name));
  return (
    <>
      <PageHeader title="Document types" subtitle="The kinds of document HR keeps in an employee's profile." />
      <Flash ok={q("ok")} err={q("err")} />
      <Card>
        <div className="space-y-2">
          {types.map((t) => (
            <form key={t.id} action={saveDocumentTypeAction} className="flex flex-wrap items-center gap-3 border-b border-border pb-2 text-sm">
              <input type="hidden" name="id" value={t.id} />
              <input name="name" defaultValue={t.name} required maxLength={60} className="input w-64" />
              <label className="flex items-center gap-2">
                <input type="checkbox" name="employeeVisible" defaultChecked={t.employeeVisible} /> Employee sees it on the phone
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="active" defaultChecked={t.active} /> In use
              </label>
              <button className="btn py-1 text-xs">Save</button>
            </form>
          ))}
          <form action={saveDocumentTypeAction} className="flex flex-wrap items-center gap-3 pt-2 text-sm">
            <input name="name" required maxLength={60} placeholder="New type, e.g. Medical certificate" className="input w-64" />
            <label className="flex items-center gap-2">
              <input type="checkbox" name="employeeVisible" defaultChecked /> Employee sees it on the phone
            </label>
            <input type="hidden" name="active" value="on" />
            <button className="btn-primary py-1 text-xs">Add</button>
          </form>
        </div>
      </Card>
      {!ctx.features["documents.employee-view"] ? (
        <p className="mt-3 text-xs text-muted-foreground">Documents on the phone are switched off (Settings → Features), so employees see none for now.</p>
      ) : null}
    </>
  );
}
