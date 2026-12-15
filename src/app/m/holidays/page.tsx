import { and, asc, eq, gte, isNull, lte, or } from "drizzle-orm";
import { db } from "@/db";
import { holidays } from "@/db/schema";
import { PhoneHeader } from "@/components/phone";
import { requireEmployee } from "@/lib/session";
import { dateLabel } from "@/lib/time";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default async function MyHolidays() {
  const { employee: emp, unit, tenant, today } = await requireEmployee();
  const year = today.slice(0, 4);
  const list = await db
    .select()
    .from(holidays)
    .where(and(eq(holidays.tenantId, tenant.id), gte(holidays.date, `${year}-01-01`), lte(holidays.date, `${Number(year) + 1}-03-31`), or(isNull(holidays.unitId), eq(holidays.unitId, emp.unitId))))
    .orderBy(asc(holidays.date));
  return (
    <main className="px-4 pt-5 pb-4">
      <PhoneHeader title="Holidays" back="/m" sub={`${unit.name} · weekly off: ${DAYS[unit.weeklyOff]}`} />
      {list.length === 0 ? (
        <p className="card p-6 text-center text-sm text-muted-foreground">No holidays listed yet.</p>
      ) : (
        <ul className="card rise divide-y divide-border text-sm">
          {list.map((h) => (
            <li key={h.id} className={`flex items-center gap-3.5 px-4 py-3 ${h.date < today ? "opacity-55" : ""}`}>
              <span className="grid w-11 shrink-0 overflow-hidden rounded-lg text-center ring-1 ring-border">
                <span className="bg-status-progress py-0.5 text-[10px] font-semibold tracking-wide text-white uppercase">{MON[Number(h.date.slice(5, 7)) - 1]}</span>
                <span className="num bg-card py-0.5 text-[17px] font-semibold">{Number(h.date.slice(8, 10))}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{h.name}</span>
                <span className="block text-xs text-muted-foreground">{dateLabel(h.date)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
