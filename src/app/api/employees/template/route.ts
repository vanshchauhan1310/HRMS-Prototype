import { employeeTemplate, xlsxResponse } from "@/lib/excel";
import { getHr } from "@/lib/session";

export async function GET() {
  const ctx = await getHr();
  if (!ctx) return new Response("Sign in first.", { status: 401 });
  return xlsxResponse(await employeeTemplate(ctx.units, ctx.categories, ctx.features.managers), "employees-template.xlsx");
}
