import { describe, expect, it } from "vitest";
import { BLANK, type DayCell } from "./attendance";
import { hourlyCounts, presenceAt } from "./presence";
import { computeDay, type DayInput } from "./rules";
import { istAt } from "./time";

const PAST = "2026-11-10";
const TODAY = "2026-11-11";
const t = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return istAt(date, h * 60 + m);
};
const base: DayInput = { punches: [], entry: null, off: null, shiftMinutes: 510, ot: null, isToday: false };

function cell(date: string, punches: string[], over: Partial<DayInput> = {}, isToday = date === TODAY): DayCell {
  const r = computeDay({ ...base, ...over, isToday, punches: punches.map((p) => t(date, p)) });
  return { ...r, date, lateMin: null, earlyMin: null, blank: false, entryId: null, locked: false };
}
const nowPast = t(TODAY, "12:00"); // any time after the past day

describe("presenceAt", () => {
  it("one pair: in from In up to (not at) Out", () => {
    const c = cell(PAST, ["09:00", "17:30"]);
    expect(["08:59", "09:00", "13:00", "17:29", "17:30"].map((x) => presenceAt(c, t(PAST, x), nowPast))).toEqual(["out", "in", "in", "in", "out"]);
  });
  it("a lunch break counts as out", () => {
    const c = cell(PAST, ["09:00", "13:00", "14:00", "17:30"]);
    expect(["12:59", "13:00", "13:30", "14:00"].map((x) => presenceAt(c, t(PAST, x), nowPast))).toEqual(["in", "out", "out", "in"]);
  });
  it("today, back from lunch and still in", () => {
    const c = cell(TODAY, ["09:00", "13:00", "14:00"]);
    const now = t(TODAY, "15:00");
    expect(presenceAt(c, t(TODAY, "13:30"), now)).toBe("out");
    expect(presenceAt(c, t(TODAY, "14:30"), now)).toBe("in");
  });
  it("a past day with an odd count is unknown after the open In", () => {
    const c = cell(PAST, ["09:00", "13:00", "14:00"]);
    expect(presenceAt(c, t(PAST, "10:00"), nowPast)).toBe("in");
    expect(presenceAt(c, t(PAST, "13:30"), nowPast)).toBe("out");
    expect(presenceAt(c, t(PAST, "15:00"), nowPast)).toBe("unknown");
  });
  it("today with one punch", () => {
    const c = cell(TODAY, ["09:00"]);
    const now = t(TODAY, "12:00");
    expect(presenceAt(c, t(TODAY, "11:00"), now)).toBe("in");
    expect(presenceAt(c, t(TODAY, "08:00"), now)).toBe("out");
  });
  it("a past day with one punch", () => {
    const c = cell(PAST, ["09:00"]);
    expect(presenceAt(c, t(PAST, "08:00"), nowPast)).toBe("out");
    expect(presenceAt(c, t(PAST, "09:00"), nowPast)).toBe("unknown");
    expect(presenceAt(c, t(PAST, "20:00"), nowPast)).toBe("unknown");
  });
  it("leave, on-duty, absent and blank cells are out", () => {
    expect(presenceAt(cell(PAST, ["09:00", "17:00"], { entry: { type: "leave" } }), t(PAST, "10:00"), nowPast)).toBe("out");
    expect(presenceAt(cell(PAST, ["09:00", "17:00"], { entry: { type: "on_duty" } }), t(PAST, "10:00"), nowPast)).toBe("out");
    expect(presenceAt(cell(PAST, []), t(PAST, "10:00"), nowPast)).toBe("out");
    expect(presenceAt({ ...BLANK, date: PAST }, t(PAST, "10:00"), nowPast)).toBe("out");
  });
  it("a time after now is unknown", () => {
    const c = cell(TODAY, ["09:00"]);
    expect(presenceAt(c, t(TODAY, "13:00"), t(TODAY, "12:00"))).toBe("unknown");
  });
});

describe("hourlyCounts", () => {
  it("three people on a past day", () => {
    const cells = [cell(PAST, ["09:00", "17:30"]), cell(PAST, ["08:30", "13:00", "14:00", "18:00"]), cell(PAST, ["10:15"])];
    const expected = Array(24).fill(0);
    expected[9] = 2; // A, B
    expected[10] = 2; // A, B (C is unknown)
    expected[11] = 2;
    expected[12] = 2;
    expected[13] = 1; // B at lunch
    expected[14] = 2;
    expected[15] = 2;
    expected[16] = 2;
    expected[17] = 2; // A until 17:30, B
    expected[18] = 0; // B out at 18:00
    expect(hourlyCounts(cells, PAST, nowPast)).toEqual(expected);
  });
  it("today at 10:30: numbers up to 10, null after", () => {
    const now = t(TODAY, "10:30");
    const cells = [cell(TODAY, ["09:00"]), cell(TODAY, ["10:10"])];
    const r = hourlyCounts(cells, TODAY, now);
    expect(r.slice(0, 11)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
    expect(r.slice(11)).toEqual(Array(13).fill(null));
  });
});
