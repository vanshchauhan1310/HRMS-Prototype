import { importEmployeesAction } from "@/app/actions/hr";
import { Card, Field, Flash, PageHeader } from "@/components/ui";
import { IMPORT_HEADERS } from "@/lib/excel";
import { readParams, type SearchParams } from "@/lib/params";
import { requireHr } from "@/lib/session";

export default async function ImportPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  return (
    <>
      <PageHeader title="Import employees from Excel" subtitle="Add many employees at once, or update them." />
      <Flash ok={q("ok")} err={q("err")} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="1. Get the template">
          <p className="mb-3 text-sm">
            The file needs these columns: <span className="font-bold">{IMPORT_HEADERS.join(", ")}</span>. The template has a Help sheet with the unit codes.
          </p>
          <a className="btn" href="/api/employees/template">
            Download template
          </a>
        </Card>
        <Card title="2. Upload it">
          <form action={importEmployeesAction} className="space-y-3">
            <Field label="Excel file (.xlsx)">
              <input type="file" name="file" accept=".xlsx" required className="input" />
            </Field>
            <button className="btn-primary">Import</button>
          </form>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>All or nothing: if any row has a problem, nothing is imported and the problems are listed.</li>
            <li>An Employee ID that already exists updates that employee.</li>
            {ctx.isAdmin ? null : <li>You can import only into your own unit.</li>}
            <li>Phone passwords are not in the file. Set them on each employee&apos;s page.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
