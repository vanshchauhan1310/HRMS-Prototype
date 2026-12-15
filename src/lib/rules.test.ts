import { describe, expect, it } from "vitest";
import { computeDay, DEFAULT_OT_RULE, dedupePunches, otFromExtra, statusCode, type DayInput } from "./rules";
import { istAt } from "./time";

const D = "2026-11-10";
const at = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return istAt(D, h * 60 + m);
};
const base: DayInput = { punches: [], entry: null, off: null, shiftMinutes: 510, ot: null, isToday: false };

describe("computeDay: the order of the rules", () => {
  it("an entry decides the day, even with punches", () => {
    const r = computeDay({ ...base, entry: { type: "on_duty" }, punches: [at("09:00")] });
    expect(r.status).toBe("on_duty");
    expect(r.missingPunch).toBe(false);
  });
  it("leave on a weekly off is still leave", () => {
    expect(computeDay({ ...base, entry: { type: "leave" }, off: "weekly" }).status).toBe("leave");
  });
  it("a leave day carries its leave type's code", () => {
    const r = computeDay({ ...base, entry: { type: "leave", leaveCode: "CL" } });
    expect(r.leaveCode).toBe("CL");
    expect(statusCode(r)).toBe("CL");
    expect(statusCode(computeDay({ ...base, entry: { type: "leave" } }))).toBe("L");
  });
  it("no punch on an off day is Off, with the reason", () => {
    const r = computeDay({ ...base, off: "holiday" });
    expect(r.status).toBe("off");
    expect(statusCode(r)).toBe("H");
    expect(statusCode(computeDay({ ...base, off: "weekly" }))).toBe("WO");
  });
  it("a punch on an off day is Present and marked as off-day work", () => {
    const r = computeDay({ ...base, off: "weekly", punches: [at("09:00"), at("14:00")] });
    expect(r.status).toBe("present");
    expect(r.offDayWork).toBe(true);
  });
  it("no punch on a working day is Absent", () => {
    expect(computeDay(base).status).toBe("absent");
  });
  it("in and out make Present with worked minutes", () => {
    const r = computeDay({ ...base, punches: [at("17:40"), at("08:50")] });
    expect(r.status).toBe("present");
    expect(r.workedMin).toBe(530);
    expect(r.missingPunch).toBe(false);
  });
});

describe("missing punch", () => {
  it("one punch on a past day is a missing punch, still Present", () => {
    const r = computeDay({ ...base, punches: [at("09:00")] });
    expect(r.status).toBe("present");
    expect(r.missingPunch).toBe(true);
    expect(r.outAt).toBeNull();
  });
  it("one punch today means still at work, not missing", () => {
    expect(computeDay({ ...base, punches: [at("09:00")], isToday: true }).missingPunch).toBe(false);
  });
  it("a double read within 2 minutes counts as one punch", () => {
    const r = computeDay({ ...base, punches: [at("09:00"), at("09:01")] });
    expect(r.missingPunch).toBe(true);
    expect(dedupePunches([at("09:00"), at("09:01"), at("17:30")])).toHaveLength(2);
  });
  it("middle punches are ignored: first is in, last is out", () => {
    const r = computeDay({ ...base, punches: [at("13:00"), at("09:00"), at("17:30"), at("14:00")] });
    expect(r.workedMin).toBe(510);
  });
});

describe("overtime", () => {
  it("counts from 30 minutes, in 30-minute steps", () => {
    expect(otFromExtra(29)).toBe(0);
    expect(otFromExtra(30)).toBe(30);
    expect(otFromExtra(59)).toBe(30);
    expect(otFromExtra(125)).toBe(120);
    expect(otFromExtra(-40)).toBe(0);
  });
  it("follows the company's own rule", () => {
    const rule = { minMinutes: 60, stepMinutes: 15 };
    expect(otFromExtra(59, rule)).toBe(0);
    expect(otFromExtra(60, rule)).toBe(60);
    expect(otFromExtra(89, rule)).toBe(75);
  });
  it("only the OT category earns it", () => {
    const punches = [at("09:00"), at("19:45")]; // 645 min, shift 510 → extra 135 → 120
    expect(computeDay({ ...base, punches, ot: DEFAULT_OT_RULE }).otMin).toBe(120);
    expect(computeDay({ ...base, punches, ot: null }).otMin).toBe(0);
  });
  it("no OT on a missing-punch day", () => {
    expect(computeDay({ ...base, punches: [at("09:00")], ot: DEFAULT_OT_RULE }).otMin).toBe(0);
  });
  it("no OT on an entry day", () => {
    expect(computeDay({ ...base, entry: { type: "on_duty" }, punches: [at("09:00"), at("21:00")], ot: DEFAULT_OT_RULE }).otMin).toBe(0);
  });
});
