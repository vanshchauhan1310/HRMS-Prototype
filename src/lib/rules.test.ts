import { describe, expect, it } from "vitest";
import {
  breakMinutes,
  nextPunchAt,
  computeDay,
  DEFAULT_OT_RULE,
  dedupePunches,
  labelPunches,
  lateEarly,
  otFromExtra,
  pairPunches,
  regulariseProblem,
  statusCode,
  type DayInput,
  type LateEarlyInput,
} from "./rules";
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
  it("breaks don't count", () => {
    const r = computeDay({ ...base, punches: [at("13:00"), at("09:00"), at("17:30"), at("14:00")] });
    expect(r.workedMin).toBe(450);
    expect(r.outAt).toEqual(at("17:30"));
    expect(r.missingPunch).toBe(false);
    expect(r.pairs).toHaveLength(2);
    expect(r.openIn).toBeNull();
  });
  it("an odd count on a past day is a missing punch; only closed pairs count", () => {
    const r = computeDay({ ...base, punches: [at("09:00"), at("13:00"), at("14:00")], ot: DEFAULT_OT_RULE });
    expect(r.missingPunch).toBe(true);
    expect(r.workedMin).toBe(240);
    expect(r.outAt).toEqual(at("13:00"));
    expect(r.otMin).toBe(0);
    expect(r.openIn).toEqual(at("14:00"));
  });
  it("an odd count today means back in, not missing", () => {
    const r = computeDay({ ...base, punches: [at("09:00"), at("13:00"), at("14:00")], isToday: true });
    expect(r.missingPunch).toBe(false);
    expect(r.openIn).toEqual(at("14:00"));
    expect(r.workedMin).toBe(240);
  });
  it("every result has pairs and openIn", () => {
    const r = computeDay(base);
    expect(r.pairs).toEqual([]);
    expect(r.openIn).toBeNull();
    expect(computeDay({ ...base, entry: { type: "leave" } }).pairs).toEqual([]);
  });
});

describe("pairPunches", () => {
  it("pairs by order and sums closed pairs", () => {
    expect(pairPunches([])).toEqual({ pairs: [], closedMin: 0, openIn: null });
    expect(pairPunches([at("09:00")])).toEqual({ pairs: [{ inAt: at("09:00"), outAt: null }], closedMin: 0, openIn: at("09:00") });
    expect(pairPunches([at("09:00"), at("17:30")])).toMatchObject({ closedMin: 510, openIn: null });
    expect(pairPunches([at("09:00"), at("13:00"), at("14:00"), at("17:30")])).toMatchObject({ closedMin: 450, openIn: null });
    const odd = pairPunches([at("09:00"), at("13:00"), at("14:00")]);
    expect(odd.closedMin).toBe(240);
    expect(odd.openIn).toEqual(at("14:00"));
    expect(odd.pairs[1]).toEqual({ inAt: at("14:00"), outAt: null });
  });
  it("rounds once at the end", () => {
    const a = new Date(at("09:00").getTime() + 20_000);
    const b = new Date(at("17:30").getTime() + 40_000);
    expect(pairPunches([a, b]).closedMin).toBe(510);
  });
  it("breaks and labels", () => {
    expect(breakMinutes(pairPunches([at("09:00"), at("13:00"), at("14:00"), at("17:30")]).pairs)).toBe(60);
    expect(breakMinutes(pairPunches([at("09:00"), at("17:30")]).pairs)).toBe(0);
    expect(labelPunches([at("09:00"), at("09:01"), at("13:00"), at("14:00")])).toEqual(["In", null, "Out", "In"]);
  });
});

describe("regulariseProblem with pairs", () => {
  it("a day whose pairs add up short can be regularised", () => {
    expect(regulariseProblem(computeDay({ ...base, punches: [at("09:00"), at("13:00"), at("14:00"), at("17:30")] }), 510)).toBeNull();
  });
  it("a past day with an odd count can be regularised", () => {
    expect(regulariseProblem(computeDay({ ...base, punches: [at("09:00"), at("13:00"), at("14:00")] }), 510)).toBeNull();
  });
  it("a full day is refused", () => {
    expect(regulariseProblem(computeDay({ ...base, punches: [at("09:00"), at("17:30")] }), 510)).toMatch(/within 30 minutes/);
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
  it("breaks are left out before OT", () => {
    const r = computeDay({ ...base, punches: [at("08:00"), at("12:00"), at("12:30"), at("18:00")], ot: DEFAULT_OT_RULE });
    expect(r.workedMin).toBe(570);
    expect(r.otMin).toBe(60);
  });
  it("no OT on an entry day", () => {
    expect(computeDay({ ...base, entry: { type: "on_duty" }, punches: [at("09:00"), at("21:00")], ot: DEFAULT_OT_RULE }).otMin).toBe(0);
  });
});

describe("lateEarly", () => {
  const SHIFT = { startMin: 540, endMin: 1050 };
  const le = (punches: string[], over: Partial<LateEarlyInput> & { isToday?: boolean; entry?: DayInput["entry"]; regularised?: boolean; off?: DayInput["off"] } = {}) => {
    const isToday = over.isToday ?? false;
    const day = computeDay({ ...base, punches: punches.map(at), isToday, entry: over.entry ?? null, regularised: over.regularised, off: over.off ?? null });
    return lateEarly({ day, shift: over.shift ?? SHIFT, graceMin: over.graceMin ?? 10, isToday, nowMin: over.nowMin ?? 0 });
  };
  const hm = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return h * 60 + m;
  };
  it("inside grace and at its edge", () => {
    expect(le(["09:05", "17:30"])).toEqual({ lateMin: 0, earlyMin: 0 });
    expect(le(["09:10", "17:20"])).toEqual({ lateMin: 0, earlyMin: 0 });
  });
  it("just past grace counts from the shift edge", () => {
    expect(le(["09:11", "17:19"])).toEqual({ lateMin: 11, earlyMin: 11 });
    expect(le(["09:25", "17:30"])).toEqual({ lateMin: 25, earlyMin: 0 });
    expect(le(["09:00", "16:50"])).toEqual({ lateMin: 0, earlyMin: 40 });
    expect(le(["08:45", "18:10"])).toEqual({ lateMin: 0, earlyMin: 0 });
    expect(le(["09:01", "17:29"], { graceMin: 0 })).toEqual({ lateMin: 1, earlyMin: 1 });
  });
  it("today", () => {
    expect(le(["09:30"], { isToday: true, nowMin: hm("12:00") })).toEqual({ lateMin: 30, earlyMin: null });
    expect(le(["09:00", "15:00"], { isToday: true, nowMin: hm("16:00") }).earlyMin).toBeNull();
    expect(le(["09:00", "15:00"], { isToday: true, nowMin: hm("18:00") }).earlyMin).toBe(150);
  });
  it("a past missing punch gets late only", () => {
    expect(le(["09:30"])).toEqual({ lateMin: 30, earlyMin: null });
  });
  it("not measured on entry, regularised, off-day or night-shift days", () => {
    for (const type of ["leave", "comp_off", "on_duty"] as const) {
      expect(le(["09:30", "16:00"], { entry: { type } })).toEqual({ lateMin: null, earlyMin: null });
    }
    expect(le(["09:30", "16:00"], { regularised: true })).toEqual({ lateMin: null, earlyMin: null });
    expect(le(["09:30", "16:00"], { off: "weekly" })).toEqual({ lateMin: null, earlyMin: null });
    expect(le(["09:30", "16:00"], { shift: { startMin: 1320, endMin: 360 } })).toEqual({ lateMin: null, earlyMin: null });
  });
  it("pairs (P-012)", () => {
    expect(le(["09:00", "13:00", "14:00"])).toEqual({ lateMin: 0, earlyMin: null });
    expect(le(["09:00", "13:00", "14:00"], { isToday: true, nowMin: hm("18:00") })).toEqual({ lateMin: 0, earlyMin: null });
    expect(le(["09:00", "13:00", "14:00", "16:50"])).toEqual({ lateMin: 0, earlyMin: 40 });
  });
});

describe("nextPunchAt (REQ-034)", () => {
  const t = (hms: string) => new Date(`2026-12-16T${hms}+05:30`);
  it("a punch counts when there is none yet, or the last counted one is 2+ minutes old", () => {
    expect(nextPunchAt([], t("09:00:00"))).toBeNull();
    expect(nextPunchAt([t("15:11:09")], t("15:13:09"))).toBeNull();
  });
  it("too soon after the last counted punch: the time it will count, rounded up to the minute", () => {
    expect(nextPunchAt([t("15:11:09")], t("15:12:31"))?.toISOString()).toBe(t("15:14:00").toISOString());
    expect(nextPunchAt([t("15:11:00")], t("15:12:59"))?.toISOString()).toBe(t("15:13:00").toISOString());
  });
  it("measures from the last counted punch, not from a double read", () => {
    // 15:11:09 counts, 15:11:26 is a double read: at 15:13:10 a punch counts again.
    expect(nextPunchAt([t("15:11:09"), t("15:11:26")], t("15:13:10"))).toBeNull();
  });
});
