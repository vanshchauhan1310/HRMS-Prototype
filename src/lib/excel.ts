// Excel in and out: the employee import, the month register and the OT report.
import ExcelJS from "exceljs";
import type { Category, Unit } from "@/db/schema";
import type { Sheet } from "./attendance";
import { totalsOf } from "./attendance";
import { employeeInput, firstError, type EmployeeInput } from "./ops-employees";
import { statusCode } from "./rules";
import { hhmm, hMm, hoursDecimal, isDate } from "./time";

export const IMPORT_HEADERS = ["Employee ID", "Name", "Department", "Designation", "Unit", "Mobile", "Category", "Joining date", "Phone check-in"] as const;
/** Optional column (managers switch): older files without it still import, and leave managers as they are. */
export const MANAGER_HEADER = "Reporting manager ID";

async function toBuffer(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function headerStyle(row: ExcelJS.Row) {
  row.font = { bold: true };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8ECF7" } };
}

export async function employeeTemplate(units: Unit[], cats: Category[], withManager = false): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Employees");
  ws.addRow([...IMPORT_HEADERS, ...(withManager ? [MANAGER_HEADER] : [])]);
  headerStyle(ws.getRow(1));
  ws.addRow(["AE9001", "Sample Name", "Fabrication", "Welder", units[0]?.code ?? "U1", "9800000000", cats[0]?.name ?? "Regular", "2026-04-01", "No", ...(withManager ? ["AE1001"] : [])]);
  ws.columns.forEach((c) => (c.width = 16));
  const help = wb.addWorksheet("Help");
  help.addRow(["Column", "What to write"]);
  headerStyle(help.getRow(1));
  help.addRow(["Unit", `Unit code: ${units.map((u) => `${u.code} (${u.name})`).join(", ")}`]);
  help.addRow(["Category", cats.map((c) => c.name).join(", ")]);
  help.addRow(["Joining date", "YYYY-MM-DD, or an Excel date. Can be empty."]);
  help.addRow(["Phone check-in", "Yes for remote-site staff who check in from the phone; otherwise No"]);
  help.addRow(["Employee ID", "An existing ID updates that employee; a new ID adds one"]);
  if (withManager) help.addRow([MANAGER_HEADER, "The Employee ID of the person this employee reports to (in the company or in this file). Empty = no manager."]);
  help.getColumn(1).width = 18;
  help.getColumn(2).width = 90;
  return toBuffer(wb);
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("").trim();
    if ("text" in v) return String(v.text).trim();
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    return "";
  }
  return String(v).trim();
}

export async function parseEmployeeSheet(
  data: ArrayBuffer,
  units: Pick<Unit, "id" | "code" | "name">[],
  cats: Pick<Category, "id" | "code" | "name">[],
): Promise<{ rows: EmployeeInput[]; errors: string[]; managers?: Map<string, string> }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data);
  } catch {
    return { rows: [], errors: ["This is not an Excel (.xlsx) file."] };
  }
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], errors: ["The file has no sheet."] };
  const col = new Map<string, number>();
  ws.getRow(1).eachCell((cell, n) => col.set(cellText(cell.value).toLowerCase(), n));
  const missing = IMPORT_HEADERS.filter((h) => !col.has(h.toLowerCase()));
  if (missing.length) return { rows: [], errors: [`Missing column(s): ${missing.join(", ")}. Use the template.`] };

  const unitBy = new Map<string, string>();
  for (const u of units) {
    unitBy.set(u.code.toLowerCase(), u.id);
    unitBy.set(u.name.toLowerCase(), u.id);
  }
  const catBy = new Map<string, string>();
  for (const c of cats) {
    catBy.set(c.code.toLowerCase(), c.id);
    catBy.set(c.name.toLowerCase(), c.id);
  }
  const rows: EmployeeInput[] = [];
  const errors: string[] = [];
  const get = (r: ExcelJS.Row, h: (typeof IMPORT_HEADERS)[number]) => cellText(r.getCell(col.get(h.toLowerCase())!).value);
  const managerCol = col.get(MANAGER_HEADER.toLowerCase());
  const managers = managerCol ? new Map<string, string>() : undefined;

  for (let n = 2; n <= ws.rowCount; n++) {
    const r = ws.getRow(n);
    const values = IMPORT_HEADERS.map((h) => get(r, h));
    if (values.every((v) => v === "")) continue;
    const categoryId = catBy.get(get(r, "Category").toLowerCase()) ?? null;
    const unitId = unitBy.get(get(r, "Unit").toLowerCase()) ?? null;
    const jd = get(r, "Joining date");
    const phone = get(r, "Phone check-in").toLowerCase();
    if (!categoryId) {
      errors.push(`Row ${n}: Category must be one of ${cats.map((c) => c.name).join(", ")}.`);
      continue;
    }
    if (!unitId) {
      errors.push(`Row ${n}: unknown unit "${get(r, "Unit")}".`);
      continue;
    }
    if (jd && !isDate(jd)) {
      errors.push(`Row ${n}: Joining date must be YYYY-MM-DD.`);
      continue;
    }
    const parsed = employeeInput.safeParse({
      code: get(r, "Employee ID"),
      name: get(r, "Name"),
      department: get(r, "Department"),
      designation: get(r, "Designation"),
      unitId,
      shiftId: null,
      mobile: get(r, "Mobile").replace(/\s+/g, ""),
      categoryId,
      joiningDate: jd || null,
      active: true,
      phoneCheckin: ["yes", "y", "true", "1"].includes(phone),
    });
    if (!parsed.success) errors.push(`Row ${n}: ${firstError(parsed.error)}`);
    else {
      rows.push(parsed.data);
      if (managers && managerCol) managers.set(parsed.data.code, cellText(r.getCell(managerCol).value));
    }
    if (errors.length >= 20) {
      errors.push("Stopped after 20 problems.");
      break;
    }
  }
  return { rows, errors, managers };
}

const FILL: Record<string, string> = {
  P: "FFE3F4EC",
  "P!": "FFFBE0DC",
  A: "FFFBE0DC",
  L: "FFE3ECFB",
  CO: "FFEEE6FB",
  OD: "FFDDF3F3",
  RG: "FFE3F4EC",
  WO: "FFF1F2F5",
  H: "FFF1F2F5",
};

export async function registerWorkbook(sheet: Sheet, unit: Unit, monthText: string, stateText: string, catName: (id: string) => string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Register");
  ws.addRow([`${unit.name} · ${monthText} · ${stateText}`]).font = { bold: true, size: 12 };
  ws.addRow(["P Present · A Absent · L Leave (or its type: PL, CL, SL …) · CO Comp-Off · OD On-Duty · WO Weekly off · H Holiday · P! Missing punch"]);
  ws.addRow([]);
  const head = ["Employee ID", "Name", "Category", ...sheet.dates.map((d) => Number(d.slice(8))), "P", "A", "L", "CO", "OD", "Off", "Missing"];
  ws.addRow(head);
  headerStyle(ws.getRow(4));
  for (const e of sheet.employees) {
    const row = sheet.cells.get(e.id);
    const codes = sheet.dates.map((d) => {
      const c = row?.get(d);
      if (!c || c.blank) return "";
      return c.missingPunch ? "P!" : statusCode(c);
    });
    const t = totalsOf(row);
    const added = ws.addRow([e.code, e.name, catName(e.categoryId), ...codes, t.present, t.absent, t.leave, t.comp_off, t.on_duty, t.off, t.missing]);
    codes.forEach((code, i) => {
      const fill = FILL[code] ?? (code ? FILL.L : undefined);
      if (fill) added.getCell(4 + i).fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
      added.getCell(4 + i).alignment = { horizontal: "center" };
    });
  }
  ws.getColumn(1).width = 12;
  ws.getColumn(2).width = 24;
  ws.getColumn(3).width = 12;
  for (let i = 0; i < sheet.dates.length; i++) ws.getColumn(4 + i).width = 4.5;
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: 4 }];

  // In-Out: one row per employee per day (blank days skipped), from the same sheet.
  const io = wb.addWorksheet("In-Out");
  io.addRow(["Employee ID", "Name", "Date", "Status", "In", "Out", "Worked", "Late (min)", "Early (min)"]);
  headerStyle(io.getRow(1));
  const time = (d: Date | null) => (d ? hhmm(d) : "");
  const pos = (n: number | null) => (n !== null && n > 0 ? n : null);
  for (const e of sheet.employees) {
    const row = sheet.cells.get(e.id);
    for (const d of sheet.dates) {
      const c = row?.get(d);
      if (!c || c.blank) continue;
      io.addRow([e.code, e.name, d, c.missingPunch ? "P!" : statusCode(c), time(c.inAt), time(c.outAt), hMm(c.workedMin), pos(c.lateMin), pos(c.earlyMin)]);
    }
  }
  io.getColumn(1).width = 12;
  io.getColumn(2).width = 24;
  io.getColumn(3).width = 12;
  for (const n of [4, 5, 6, 7]) io.getColumn(n).width = 8;
  io.getColumn(8).width = 10;
  io.getColumn(9).width = 11;
  io.views = [{ state: "frozen", ySplit: 1 }];
  return toBuffer(wb);
}

export async function overtimeWorkbook(sheet: Sheet, unit: Unit, monthText: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Overtime");
  ws.addRow([`${unit.name} · Overtime hours · ${monthText}`]).font = { bold: true, size: 12 };
  ws.addRow([]);
  ws.addRow(["Employee ID", "Name", ...sheet.dates.map((d) => Number(d.slice(8))), "Total hours"]);
  headerStyle(ws.getRow(3));
  for (const e of sheet.employees.filter((x) => sheet.otCategoryIds.has(x.categoryId))) {
    const row = sheet.cells.get(e.id);
    const hours = sheet.dates.map((d) => {
      const c = row?.get(d);
      return c && !c.blank && c.otMin > 0 ? hoursDecimal(c.otMin) : null;
    });
    ws.addRow([e.code, e.name, ...hours, hoursDecimal(totalsOf(row).otMin)]);
  }
  ws.getColumn(1).width = 12;
  ws.getColumn(2).width = 24;
  for (let i = 0; i < sheet.dates.length; i++) ws.getColumn(3 + i).width = 5;
  ws.getColumn(3 + sheet.dates.length).width = 12;
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: 3 }];
  return toBuffer(wb);
}

export function xlsxResponse(buf: Buffer, filename: string): Response {
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
