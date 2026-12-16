import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { Employee, Unit } from "@/db/schema";
import { BLANK, type DayCell, type Sheet } from "./attendance";
import { registerWorkbook } from "./excel";
import { hMm, istAt } from "./time";

describe("hMm", () => {
  it("hours and zero-padded minutes", () => {
    expect(hMm(510)).toBe("8:30");
    expect(hMm(65)).toBe("1:05");
    expect(hMm(600)).toBe("10:00");
    expect(hMm(0)).toBe("");
    expect(hMm(-5)).toBe("");
  });
});

describe("registerWorkbook", () => {
  const dates = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"];
  const at = (d: string, min: number) => istAt(d, min);
  const present = (date: string, over: Partial<DayCell> = {}): DayCell => ({
    ...BLANK,
    blank: false,
    status: "present",
    date,
    inAt: at(date, 540),
    outAt: at(date, 1050),
    workedMin: 510,
    lateMin: 0,
    earlyMin: 0,
    ...over,
  });
  const emp = { id: "e1", code: "AE1001", name: "Asha Rao", categoryId: "c1" } as Employee;
  const row = new Map<string, DayCell>([
    [dates[0], present(dates[0])],
    [dates[1], present(dates[1], { inAt: at(dates[1], 565), outAt: at(dates[1], 1010), workedMin: 445, lateMin: 25, earlyMin: 40 })],
    [dates[2], { ...BLANK, blank: false, date: dates[2], status: "absent" }],
    [dates[3], present(dates[3], { inAt: at(dates[3], 570), outAt: null, workedMin: 0, missingPunch: true, lateMin: 30, earlyMin: null })],
  ]);
  const blankEmp = { id: "e2", code: "AE1002", name: "Not Joined", categoryId: "c1" } as Employee;
  const sheet: Sheet = {
    employees: [emp, blankEmp],
    units: new Map(),
    dates,
    cells: new Map([
      ["e1", row],
      ["e2", new Map(dates.map((d) => [d, { ...BLANK, date: d }]))],
    ]),
    otCategoryIds: new Set(),
    shiftMinutes: new Map(),
    shiftWindow: new Map(),
    graceMin: 10,
  };
  const unit = { id: "u1", code: "U1", name: "Unit 1" } as Unit;

  it("has Register (unchanged header) and In-Out sheets", async () => {
    const buf = await registerWorkbook(sheet, unit, "Nov 2026", "Open", () => "Regular");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Register", "In-Out"]);
    const reg = wb.getWorksheet("Register")!;
    expect((reg.getRow(4).values as unknown[]).slice(1)).toEqual(["Employee ID", "Name", "Category", 2, 3, 4, 5, "P", "A", "L", "CO", "OD", "Off", "Missing"]);

    const io = wb.getWorksheet("In-Out")!;
    const vals = (n: number) => (io.getRow(n).values as unknown[]).slice(1);
    expect(vals(1)).toEqual(["Employee ID", "Name", "Date", "Status", "In", "Out", "Worked", "Late (min)", "Early (min)"]);
    expect(io.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    // Present, on time: late and early empty
    expect(vals(2)).toEqual(["AE1001", "Asha Rao", "2026-11-02", "P", "09:00", "17:30", "8:30"]);
    // Late and early
    expect(vals(3)).toEqual(["AE1001", "Asha Rao", "2026-11-03", "P", "09:25", "16:50", "7:25", 25, 40]);
    // Absent: empty times
    const absent = vals(4);
    expect(absent.slice(0, 4)).toEqual(["AE1001", "Asha Rao", "2026-11-04", "A"]);
    expect(absent.slice(4).filter((v) => v !== "" && v !== undefined && v !== null)).toEqual([]);
    // Missing punch: P!, empty Out and Early, Late filled
    const miss = io.getRow(5);
    expect(miss.getCell(4).value).toBe("P!");
    expect(miss.getCell(5).value).toBe("09:30");
    expect(miss.getCell(6).value ?? "").toBe("");
    expect(miss.getCell(8).value).toBe(30);
    expect(miss.getCell(9).value ?? null).toBeNull();
    // Blank cells give no rows
    expect(io.rowCount).toBe(5);
  });
});
