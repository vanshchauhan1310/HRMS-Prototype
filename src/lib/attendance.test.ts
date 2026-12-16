import { describe, expect, it } from "vitest";
import { BLANK, DEFAULT_SHIFT, DEFAULT_SHIFT_MINUTES, dayTimeline, punchTimesByDay, rangeFor, shiftLength, spreadApplied, totalsOf, type DayCell } from "./attendance";
import { istAt } from "./time";

const cell = (date: string, over: Partial<DayCell>): DayCell => ({ ...BLANK, blank: false, status: "present", date, ...over });

describe("default shift", () => {
  it("09:00–17:30 matches the default shift length", () => {
    expect(shiftLength(DEFAULT_SHIFT.startMin, DEFAULT_SHIFT.endMin)).toBe(DEFAULT_SHIFT_MINUTES);
  });
});

describe("totalsOf late and early", () => {
  it("counts days above 0; null counts as neither; blank cells are skipped", () => {
    const row = new Map<string, DayCell>([
      ["2026-11-02", cell("2026-11-02", { lateMin: 25, earlyMin: 0 })],
      ["2026-11-03", cell("2026-11-03", { lateMin: 0, earlyMin: 40 })],
      ["2026-11-04", cell("2026-11-04", { lateMin: 11, earlyMin: 11 })],
      ["2026-11-05", cell("2026-11-05", { lateMin: null, earlyMin: null, status: "leave" })],
      ["2026-11-06", cell("2026-11-06", { lateMin: 30, earlyMin: null, missingPunch: true })],
      ["2026-11-07", { ...BLANK, date: "2026-11-07", lateMin: 99 }],
    ]);
    const t = totalsOf(row);
    expect(t.late).toBe(3);
    expect(t.early).toBe(2);
    expect(t.present).toBe(4);
    expect(t.leave).toBe(1);
    expect(t.missing).toBe(1);
  });
});

describe("rangeFor", () => {
  const today = "2026-12-16";
  it("defaults to the current month up to today", () => {
    expect(rangeFor(undefined, undefined, today)).toEqual({ from: "2026-12-01", to: today, note: null });
    expect(rangeFor("x", "y", today)).toEqual({ from: "2026-12-01", to: today, note: null });
  });
  it("a future to becomes today", () => {
    expect(rangeFor("2026-12-05", "2027-01-10", today)).toEqual({ from: "2026-12-05", to: today, note: null });
  });
  it("from after to collapses to to", () => {
    expect(rangeFor("2026-12-10", "2026-12-03", today)).toEqual({ from: "2026-12-03", to: "2026-12-03", note: null });
  });
  it("exactly 62 days is kept", () => {
    expect(rangeFor("2026-10-16", today, today)).toEqual({ from: "2026-10-16", to: today, note: null });
  });
  it("63 days keeps the last 62", () => {
    expect(rangeFor("2026-10-15", today, today)).toEqual({ from: "2026-10-16", to: today, note: "Shown the last 62 days up to Wed 16 Dec 2026." });
  });
});

describe("punchTimesByDay", () => {
  it("groups by IST day and labels In/Out, double reads null", () => {
    const d = "2026-11-10";
    const m = punchTimesByDay([istAt(d, 840), istAt(d, 540), istAt(d, 541), istAt(d, 780)]);
    expect(m.get(d)).toEqual([
      { time: "09:00", label: "In" },
      { time: "09:01", label: null },
      { time: "13:00", label: "Out" },
      { time: "14:00", label: "In" },
    ]);
  });
  it("punches either side of IST midnight fall on their own days", () => {
    const m = punchTimesByDay([istAt("2026-11-10", 1439), istAt("2026-11-11", 0)]);
    expect(m.get("2026-11-10")).toEqual([{ time: "23:59", label: "In" }]);
    expect(m.get("2026-11-11")).toEqual([{ time: "00:00", label: "In" }]);
  });
  it("carries each punch's source when given (REQ-020 #6)", () => {
    const d = "2026-11-10";
    const m = punchTimesByDay([
      { at: istAt(d, 780), source: "web" },
      { at: istAt(d, 540), source: "device" },
      { at: istAt(d, 541), source: "phone" },
    ]);
    expect(m.get(d)).toEqual([
      { time: "09:00", label: "In", source: "device" },
      { time: "09:01", label: null, source: "phone" },
      { time: "13:00", label: "Out", source: "web" },
    ]);
  });
});

describe("spreadApplied (REQ-026)", () => {
  const row = (over: Partial<Parameters<typeof spreadApplied>[0][number]>) => ({ type: "leave", status: "pending", fromDate: "2026-12-20", toDate: "2026-12-21", leaveCode: "cl", ...over });
  it("codes leave by its type, comp-off as CO, on-duty as OD, and clips to the range", () => {
    const m = spreadApplied(
      [row({ fromDate: "2026-11-30", toDate: "2026-12-01" }), row({ type: "comp_off", fromDate: "2026-12-05", toDate: "2026-12-05", leaveCode: null }), row({ type: "on_duty", status: "approved", fromDate: "2026-12-31", toDate: "2027-01-02", leaveCode: null })],
      "2026-12-01",
      "2026-12-31",
    );
    expect([...m.keys()]).toEqual(["2026-12-01", "2026-12-05", "2026-12-31"]);
    expect(m.get("2026-12-01")).toEqual({ type: "leave", code: "CL", status: "pending" });
    expect(m.get("2026-12-05")?.code).toBe("CO");
    expect(m.get("2026-12-31")).toEqual({ type: "on_duty", code: "OD", status: "approved" });
  });
  it("approved beats waiting; rejected, cancelled and other kinds are skipped", () => {
    const m = spreadApplied(
      [row({ status: "approved", leaveCode: "PL" }), row({ leaveCode: "SL" }), row({ status: "rejected", fromDate: "2026-12-22", toDate: "2026-12-22" }), row({ type: "regularise", fromDate: "2026-12-23", toDate: "2026-12-23" })],
      "2026-12-01",
      "2026-12-31",
    );
    expect(m.get("2026-12-20")).toEqual({ type: "leave", code: "PL", status: "approved" });
    expect(m.size).toBe(2);
  });
});

describe("dayTimeline (REQ-031)", () => {
  const at = (hm: string) => istAt("2026-12-16", Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)));
  it("marks worked stretches and breaks between counted punches", () => {
    const t = dayTimeline([
      { at: at("13:00"), source: "device" },
      { at: at("09:00"), source: "device" },
      { at: at("13:30"), source: "phone" },
      { at: at("18:05"), source: "manual" },
    ]);
    expect(t.map((s) => [s.time, s.label, s.gapKind, s.gapMin])).toEqual([
      ["09:00", "In", undefined, undefined],
      ["13:00", "Out", "worked", 240],
      ["13:30", "In", "break", 30],
      ["18:05", "Out", "worked", 275],
    ]);
    expect(t[2].source).toBe("phone");
  });
  it("a double read has no gap and doesn't break the chain; an open In has nothing after it", () => {
    const t = dayTimeline([
      { at: at("09:00"), source: "device" },
      { at: at("09:00"), source: "device" },
      { at: at("12:00"), source: "device" },
      { at: at("12:45"), source: "device" },
    ]);
    expect(t[1].label).toBeNull();
    expect(t[1].gapMin).toBeUndefined();
    expect(t[2]).toMatchObject({ label: "Out", gapKind: "worked", gapMin: 180 });
    expect(t[3]).toMatchObject({ label: "In", gapKind: "break", gapMin: 45 });
  });
});
