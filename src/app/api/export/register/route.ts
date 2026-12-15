import { db } from "@/db";
import { loadSheet } from "@/lib/attendance";
import { registerWorkbook, xlsxResponse } from "@/lib/excel";
import { getMonthLock } from "@/lib/months";
import { canSeeUnit } from "@/lib/scope";
import { getHr } from "@/lib/session";
import { isMonth, monthDays, monthLabel } from "@/lib/time";

export async function GET(req: Request) {
  const ctx = await getHr();
  if (!ctx) return new Response("Sign in first.", { status: 401 });
  const url = new URL(req.url);
  const unitId = url.searchParams.get("unit");
  const month = url.searchParams.get("month");
  if (!canSeeUnit(ctx.allowed, unitId) || !isMonth(month)) return new Response("Not allowed.", { status: 403 });
  const unit = ctx.units.find((u) => u.id === unitId)!;
  const days = monthDays(month);
  const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds: [unit.id], from: days[0], to: days[days.length - 1], today: ctx.today });
  const lock = await getMonthLock(db, ctx.tenantId, unit.id, month);
  const state = lock?.status === "locked" ? "Locked" : lock?.status === "verified" ? "Verified, not locked" : "Open, not verified";
  const buf = await registerWorkbook(sheet, unit, monthLabel(month), state, (id) => ctx.categoryById.get(id)?.name ?? "");
  return xlsxResponse(buf, `register-${unit.code}-${month}.xlsx`);
}
