import { and, desc, eq, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { Download, Eye, FileText, Wallet } from "lucide-react";
import { db } from "@/db";
import { payslips } from "@/db/schema";
import { PhoneHeader } from "@/components/phone";
import { requireEmployee } from "@/lib/session";
import { monthLabel } from "@/lib/time";

export default async function MyPayslips() {
  const { employee: emp, tenant, can } = await requireEmployee();
  if (!can.payslips) notFound();
  const list = await db
    .select()
    .from(payslips)
    .where(and(eq(payslips.tenantId, tenant.id), eq(payslips.employeeId, emp.id), isNull(payslips.replacedAt)))
    .orderBy(desc(payslips.month));
  return (
    <main className="px-4 pt-5 pb-4">
      <PhoneHeader title="My payslips" sub="From your company's payroll. Ask HR if a month is missing." />
      {list.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
          <Wallet aria-hidden className="size-6" />
          No payslips yet.
        </div>
      ) : (
        <ul className="card rise divide-y divide-border">
          {list.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
                  <FileText aria-hidden className="size-[18px]" />
                </span>
                <span>
                  <span className="block font-semibold">{monthLabel(p.month)}</span>
                  <span className="block text-xs text-muted-foreground">Payslip · PDF</span>
                </span>
              </span>
              <span className="flex shrink-0 gap-3">
                <a className="btn hit h-9 w-9 px-0" href={`/api/files/payslip/${p.id}`} target="_blank" rel="noreferrer" aria-label={`View ${monthLabel(p.month)}`} title="View">
                  <Eye aria-hidden className="size-4" />
                </a>
                <a className="btn-primary hit h-9 w-9 px-0" href={`/api/files/payslip/${p.id}?download=1`} aria-label={`Download ${monthLabel(p.month)}`} title="Download">
                  <Download aria-hidden className="size-4" />
                </a>
              </span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
