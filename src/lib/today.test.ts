import { describe, expect, it } from "vitest";
import { breakMinutes, dedupePunches, pairPunches } from "./rules";
import { istAt } from "./time";
import { countsLine, dayNoteOf, punchFixLinkDay, timelineChips, todaySummary, type PunchSource, type TodayPunch } from "./today";

const D = "2026-12-16";
const at = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return istAt(D, h * 60 + m);
};
const ps = (...xs: [string, PunchSource?][]): TodayPunch[] => xs.map(([t, s]) => ({ at: at(t), source: s ?? "device" }));
const cell = { lateMin: null, earlyMin: null, otMin: 0 };
const shift = { minutes: 510, earnsOt: false };

describe("todaySummary (REQ-018 #1)", () => {
  it("no punch", () => {
    const s = todaySummary([], null, shift);
    expect(s).toMatchObject({ timeline: [], ins: 0, outs: 0, closedMin: 0, openIn: null, breakMin: 0, shiftMin: 510, lateMin: null, earlyMin: null, otMin: null });
    expect(countsLine(s)).toBe("0 check-ins · 0 check-outs");
  });

  it("one In: open, nothing closed", () => {
    const s = todaySummary(ps(["09:02", "phone"]), cell, shift);
    expect(s.timeline.map((t) => [t.label, t.source])).toEqual([["In", "phone"]]);
    expect([s.ins, s.outs, s.closedMin, s.breakMin]).toEqual([1, 0, 0, 0]);
    expect(s.openIn).toEqual(at("09:02"));
    expect(countsLine(s)).toBe("1 check-in · 0 check-outs");
  });

  it("In/Out", () => {
    const s = todaySummary(ps(["09:00"], ["17:30"]), cell, shift);
    expect(s.timeline.map((t) => t.label)).toEqual(["In", "Out"]);
    expect([s.ins, s.outs, s.closedMin, s.breakMin, s.openIn]).toEqual([1, 1, 510, 0, null]);
  });

  it("In/Out/In: the open In counts nothing yet; the gap is a break", () => {
    const s = todaySummary(ps(["09:00"], ["13:00"], ["13:45", "web"]), cell, shift);
    expect(s.timeline.map((t) => `${t.label} ${t.source}`)).toEqual(["In device", "Out device", "In web"]);
    expect([s.ins, s.outs, s.closedMin, s.breakMin]).toEqual([2, 1, 240, 45]);
    expect(s.openIn).toEqual(at("13:45"));
  });

  it("In/Out/In/Out with a 60-minute break, given out of order", () => {
    const s = todaySummary(ps(["18:30"], ["09:00"], ["14:00"], ["13:00"]), cell, shift);
    expect(timelineChips(s.timeline).map((c) => `${c.label} ${c.time}`)).toEqual(["In 09:00", "Out 13:00", "In 14:00", "Out 18:30"]);
    expect([s.ins, s.outs, s.closedMin, s.breakMin, s.openIn]).toEqual([2, 2, 510, 60, null]);
  });

  it("a double read 09:00/09:01 is counted once", () => {
    const s = todaySummary(ps(["09:00"], ["09:01"], ["17:00"]), cell, shift);
    expect(s.timeline.map((t) => t.label)).toEqual(["In", "Out"]);
    expect([s.ins, s.outs, s.closedMin]).toEqual([1, 1, 480]);
  });

  it("matches pairPunches(dedupePunches) and breakMinutes", () => {
    const list = ps(["08:59"], ["09:00"], ["12:00"], ["12:01"], ["12:40"], ["17:31"], ["19:00"]);
    const s = todaySummary(list, cell, shift);
    const kept = dedupePunches(list.map((p) => p.at));
    const p = pairPunches(kept);
    expect(s.timeline.map((t) => t.at)).toEqual(kept);
    expect(s.closedMin).toBe(p.closedMin);
    expect(s.openIn).toEqual(p.openIn);
    expect(s.breakMin).toBe(breakMinutes(p.pairs));
  });

  it("late, early and OT come from the cell; OT is null when not earned", () => {
    const c = { lateMin: 12, earlyMin: 0, otMin: 60 };
    expect(todaySummary([], c, shift)).toMatchObject({ lateMin: 12, earlyMin: 0, otMin: null });
    expect(todaySummary([], c, { minutes: 480, earnsOt: true })).toMatchObject({ shiftMin: 480, otMin: 60 });
    expect(todaySummary([], null, { minutes: 480, earnsOt: true }).otMin).toBe(0);
  });
});

describe("dayNoteOf", () => {
  it("names a leave, comp-off, on-duty or off day; nothing for a working day", () => {
    expect(dayNoteOf({ blank: false, status: "leave", leaveCode: "CL" })).toBe("On leave today (CL)");
    expect(dayNoteOf({ blank: false, status: "comp_off" })).toBe("Comp-off today");
    expect(dayNoteOf({ blank: false, status: "on_duty" })).toBe("On duty today");
    expect(dayNoteOf({ blank: false, status: "off", offReason: "holiday" })).toBe("Holiday today");
    expect(dayNoteOf({ blank: false, status: "off", offReason: "weekly_off" })).toBe("Weekly off today");
    expect(dayNoteOf({ blank: false, status: "present" })).toBeNull();
    expect(dayNoteOf({ blank: true, status: "leave" })).toBeNull();
    expect(dayNoteOf(null)).toBeNull();
  });
});

describe("punchFixLinkDay (REQ-019 #9)", () => {
  const base = { today: "2026-12-16", todayPunches: 0, nowMin: 600, shiftStartMin: 540, weekAgo: "2026-12-09" };
  const cell = (date: string, o: Partial<{ blank: boolean; status: string; missingPunch: boolean }> = {}) => ({ date, blank: false, status: "present", missingPunch: false, ...o });
  it("today with no punch, past the shift start", () => {
    expect(punchFixLinkDay([cell("2026-12-16", { status: "absent" })], base)).toBe("2026-12-16");
    expect(punchFixLinkDay([cell("2026-12-16", { status: "absent" })], { ...base, nowMin: 500 })).toBeNull();
    expect(punchFixLinkDay([cell("2026-12-16", { status: "off" })], base)).toBeNull();
  });
  it("the newest missing-punch day in the last 7 days", () => {
    const cells = [cell("2026-12-05", { missingPunch: true }), cell("2026-12-10", { missingPunch: true }), cell("2026-12-12", { missingPunch: true }), cell("2026-12-16")];
    expect(punchFixLinkDay(cells, { ...base, todayPunches: 1 })).toBe("2026-12-12");
    expect(punchFixLinkDay([cell("2026-12-05", { missingPunch: true })], base)).toBeNull();
  });
});
