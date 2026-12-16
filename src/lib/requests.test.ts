import { describe, expect, it } from "vitest";
import { compOffBalance, type CompOffRow } from "./compoff";
import { entitledFromRows, FEATURES, resolveFeatures, type EntitlementState } from "./features";
import { buildOrgTree, wouldCycle } from "./people";
import { anyRequests, requestRights } from "./requests";
import { compOffClaimProblem, computeDay, isDayEntryType, punchFixLabel, punchFixProblem, REGULARISE_SHORT_MINUTES, regulariseProblem, statusCode, type DayInput } from "./rules";
import { readSettings } from "./tenant-settings";
import { dateLabel as dateLabelOf, istAt, weekOf } from "./time";

const D = "2026-12-10";
const at = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return istAt(D, h * 60 + m);
};
const base: DayInput = { punches: [], entry: null, off: null, shiftMinutes: 510, ot: null, isToday: false };
const day = (over: Partial<DayInput>) => computeDay({ ...base, ...over });
const rows = (o: Record<string, boolean>) => new Map<string, EntitlementState>(Object.entries(o).map(([k, v]) => [k, { enabled: v, expiresAt: null }]));

describe("regularisation: a short day or missed punch-out counts as present with full shift hours", () => {
  it("an approved regularisation makes a missed punch-out a full present day", () => {
    const r = day({ punches: [at("09:05")], regularised: true });
    expect(r.status).toBe("present");
    expect(r.missingPunch).toBe(false);
    expect(r.workedMin).toBe(510);
    expect(r.otMin).toBe(0);
    expect(r.regularised).toBe(true);
    expect(statusCode(r)).toBe("RG");
  });
  it("a left-early day gets the shift's hours, not the punches'", () => {
    const r = day({ punches: [at("09:05"), at("13:30")], regularised: true, ot: { minMinutes: 30, stepMinutes: 30 } });
    expect(r.workedMin).toBe(510);
    expect(r.otMin).toBe(0);
  });
  it("leave, comp-off and on-duty still decide the day over a regularisation", () => {
    expect(day({ entry: { type: "on_duty" }, regularised: true }).status).toBe("on_duty");
  });
  it("without a regularisation nothing changes", () => {
    const r = day({ punches: [at("09:05")] });
    expect(r.missingPunch).toBe(true);
    expect(r.regularised).toBe(false);
    expect(statusCode(r)).toBe("P");
  });
});

describe("which days can be regularised", () => {
  it("a missed punch-out can", () => {
    expect(regulariseProblem(day({ punches: [at("09:05")] }), 510)).toBeNull();
  });
  it("today, still in, can (leaving now without a punch)", () => {
    expect(regulariseProblem(day({ punches: [at("09:05")], isToday: true }), 510)).toBeNull();
  });
  it(`a day ${REGULARISE_SHORT_MINUTES}+ minutes short can; a few minutes short can't`, () => {
    expect(regulariseProblem(day({ punches: [at("09:00"), at("13:30")] }), 510)).toBeNull();
    expect(regulariseProblem(day({ punches: [at("09:00"), at("17:00")] }), 510)).toBeNull(); // 30 short
    expect(regulariseProblem(day({ punches: [at("09:10"), at("17:30")] }), 510)).toMatch(/within 30 minutes/);
    expect(regulariseProblem(day({ punches: [at("09:00"), at("18:00")] }), 510)).toMatch(/within 30 minutes/);
  });
  it("absent, leave, off days and work on an off day can't", () => {
    expect(regulariseProblem(day({}), 510)).toMatch(/no punch/);
    expect(regulariseProblem(day({ entry: { type: "leave", leaveCode: "CL" } }), 510)).toMatch(/already Leave/);
    expect(regulariseProblem(day({ off: "weekly" }), 510)).toMatch(/weekly off/);
    expect(regulariseProblem(day({ off: "weekly", punches: [at("09:00")] }), 510)).toMatch(/weekly off/);
  });
  it("a regularised day can't be regularised again", () => {
    expect(regulariseProblem(day({ punches: [at("09:05")], regularised: true }), 510)).toMatch(/already regularised/);
  });
  it("the weekly limit counts Monday to Sunday", () => {
    expect(weekOf("2026-12-15")).toEqual({ from: "2026-12-14", to: "2026-12-20" }); // a Tuesday
    expect(weekOf("2026-12-14")).toEqual({ from: "2026-12-14", to: "2026-12-20" }); // Monday
    expect(weekOf("2026-12-20")).toEqual({ from: "2026-12-14", to: "2026-12-20" }); // Sunday
  });
  it("the per-week number is a company rule: 1 by default, 1 to 7", () => {
    expect(readSettings({}).regularisePerWeek).toBe(1);
    expect(readSettings({ regularisePerWeek: 2 }).regularisePerWeek).toBe(2);
    expect(readSettings({ regularisePerWeek: 0 }).regularisePerWeek).toBe(1);
    expect(readSettings({ regularisePerWeek: 9 }).regularisePerWeek).toBe(1);
  });
});

describe("comp-off", () => {
  it("is claimed for an off day with an in and an out punch only", () => {
    expect(compOffClaimProblem(day({ off: "weekly", punches: [at("09:00"), at("14:00")] }))).toBeNull();
    expect(compOffClaimProblem(day({ off: "holiday", punches: [at("09:00")] }))).toMatch(/punch-out is missing/);
    expect(compOffClaimProblem(day({ punches: [at("09:00"), at("17:30")] }))).toMatch(/weekly off or holiday/);
    expect(compOffClaimProblem(day({ off: "weekly" }))).toMatch(/weekly off or holiday/);
  });
  it("balance = approved claims − comp-off days taken; waiting requests lower what is available", () => {
    const isOff = (d: string) => d === "2026-12-13";
    const r: CompOffRow[] = [
      { id: "c1", type: "comp_off_claim", status: "approved", from: "2026-12-06", to: "2026-12-06" },
      { id: "c2", type: "comp_off_claim", status: "approved", from: "2026-12-13", to: "2026-12-13" },
      { id: "c3", type: "comp_off_claim", status: "pending", from: "2026-11-29", to: "2026-11-29" },
      { id: "t1", type: "comp_off", status: "approved", from: "2026-12-12", to: "2026-12-14" }, // 13th is off: 2 days
      { id: "t2", type: "comp_off", status: "pending", from: "2026-12-18", to: "2026-12-18" },
    ];
    expect(compOffBalance(r, isOff)).toEqual({ earned: 2, taken: 2, pending: 1, balance: 0, available: -1, claimsWaiting: 1 });
    // Re-checking a request leaves itself out
    expect(compOffBalance(r, isOff, "t2").available).toBe(0);
  });
});

describe("the people hierarchy", () => {
  const managerOf = new Map<string, string | null>([
    ["head", null],
    ["lead", "head"],
    ["a", "lead"],
    ["b", "lead"],
  ]);
  it("nobody can report to themselves or round a loop", () => {
    expect(wouldCycle(managerOf, "a", "a")).toBe(true);
    expect(wouldCycle(managerOf, "head", "a")).toBe(true); // a → lead → head
    expect(wouldCycle(managerOf, "lead", "b")).toBe(true);
    expect(wouldCycle(managerOf, "a", "b")).toBe(false);
    expect(wouldCycle(managerOf, "b", null)).toBe(false);
  });
  it("builds the tree with team sizes; a manager outside the list makes a root", () => {
    const people = [
      { id: "head", managerId: null },
      { id: "lead", managerId: "head" },
      { id: "a", managerId: "lead" },
      { id: "b", managerId: "lead" },
      { id: "x", managerId: "someone-in-another-unit" },
    ];
    const tree = buildOrgTree(people);
    expect(tree.map((n) => n.person.id)).toEqual(["head", "x"]);
    expect(tree[0].size).toBe(3);
    expect(tree[0].reports[0].reports.map((n) => n.person.id)).toEqual(["a", "b"]);
  });
  it("bad data with a loop still shows everyone once", () => {
    const tree = buildOrgTree([
      { id: "p", managerId: "q" },
      { id: "q", managerId: "p" },
    ]);
    const ids: string[] = [];
    const walk = (n: (typeof tree)[number]) => {
      ids.push(n.person.id);
      n.reports.forEach(walk);
    };
    tree.forEach(walk);
    expect(ids.sort()).toEqual(["p", "q"]);
  });
});

describe("new switches stay off for other tenants (per-tenant, set only by ROQIT)", () => {
  const NEW = ["managers", "comp-off", "employee-app.on-duty", "employee-app.regularise"] as const;
  it("are in the catalog and off by default", () => {
    const f = resolveFeatures(rows({}));
    for (const k of NEW) {
      expect(FEATURES.some((x) => x.key === k)).toBe(true);
      expect(f[k]).toBe(false);
    }
    // Leave is open to everyone (REQ-009), so the Requests inbox and tab are always there.
    expect(anyRequests(f)).toBe(true);
  });
  it("phone on-duty and regularisation need the phone app on", () => {
    expect(entitledFromRows(rows({ "employee-app": false, "employee-app.regularise": true }), "employee-app.regularise")).toBe(false);
    expect(entitledFromRows(rows({ "employee-app.regularise": true }), "employee-app.regularise")).toBe(true);
  });
  it("what an employee may ask for follows the switches and their category", () => {
    const all = resolveFeatures(rows(Object.fromEntries(FEATURES.map((x) => [x.key, true]))));
    expect(requestRights(all, { leave: true })).toEqual({ leave: true, comp_off: true, comp_off_claim: true, on_duty: true, regularise: true, punch_fix: true });
    // Contractual staff (no leave): plain leave (REQ-009), no comp-off, but on-duty and regularisation
    expect(requestRights(all, { leave: false })).toEqual({ leave: true, comp_off: false, comp_off_claim: false, on_duty: true, regularise: true, punch_fix: true });
    // Every switch off: only leave
    const none = resolveFeatures(rows({}));
    expect(requestRights(none, { leave: true })).toEqual({ leave: true, comp_off: false, comp_off_claim: false, on_duty: false, regularise: false, punch_fix: false });
  });
});

describe("REQ-009: leave requests for every category, in every tenant", () => {
  const all = resolveFeatures(rows(Object.fromEntries(FEATURES.map((x) => [x.key, true]))));
  const none = resolveFeatures(rows({}));
  it("requestRights gives leave for any features and any category", () => {
    for (const f of [all, none, resolveFeatures(rows({ leave: false })), resolveFeatures(rows({ "leave.requests": false }))]) {
      for (const cat of [{ leave: true }, { leave: false }, undefined]) expect(requestRights(f, cat).leave).toBe(true);
    }
  });
  it("comp-off, on-duty and regularise still follow their switches", () => {
    expect(requestRights(all, { leave: true })).toEqual({ leave: true, comp_off: true, comp_off_claim: true, on_duty: true, regularise: true, punch_fix: true });
    expect(requestRights(none, undefined)).toEqual({ leave: true, comp_off: false, comp_off_claim: false, on_duty: false, regularise: false, punch_fix: false });
  });
  it("anyRequests is true even with every switch off", () => {
    expect(anyRequests(none)).toBe(true);
    expect(anyRequests(all)).toBe(true);
  });
  it("the leave.requests switch stays in the catalog, unused", () => {
    const f = FEATURES.find((x) => x.key === "leave.requests");
    expect(f).toBeDefined();
    expect(f?.defaultEnabled).toBe(false);
    expect(f?.description).toMatch(/^No longer used/);
  });
});

describe("REQ-019: missed-punch fix", () => {
  const d = "2026-12-10";
  const cell = { status: "absent" as const, regularised: false, blank: false };
  const now = istAt("2026-12-16", 600);
  const ok = { cell, dayPunches: [] as Date[], at: istAt(d, 540), now, date: d };
  it("requestRights follows its own switch", () => {
    expect(requestRights(resolveFeatures(rows({ "employee-app.punch-fix": true })), { leave: true }).punch_fix).toBe(true);
    expect(requestRights(resolveFeatures(rows({ "employee-app.regularise": true })), { leave: true }).punch_fix).toBe(false);
  });
  it("allowed on an absent day, an off day and a present day with other punches", () => {
    expect(punchFixProblem(ok)).toBeNull();
    expect(punchFixProblem({ ...ok, cell: { status: "off", regularised: false } })).toBeNull();
    expect(punchFixProblem({ ...ok, cell: { status: "present", regularised: false }, dayPunches: [istAt(d, 1020)] })).toBeNull();
  });
  it("a time in the future", () => {
    expect(punchFixProblem({ ...ok, date: "2026-12-16", at: istAt("2026-12-16", 700) })).toBe("A punch can't be in the future.");
  });
  it("a time not on the day", () => {
    expect(punchFixProblem({ ...ok, at: istAt("2026-12-11", 540) })).toBe(`The time must be on ${dateLabelOf(d)}.`);
  });
  it("a blank day", () => {
    expect(punchFixProblem({ ...ok, cell: { status: "absent", regularised: false, blank: true } })).toBe("There is no attendance for this day yet.");
    expect(punchFixProblem({ ...ok, cell: undefined })).toBe("There is no attendance for this day yet.");
  });
  it("a leave, comp-off or on-duty day", () => {
    expect(punchFixProblem({ ...ok, cell: { status: "leave", regularised: false } })).toBe("This day is already Leave.");
    expect(punchFixProblem({ ...ok, cell: { status: "on_duty", regularised: false } })).toMatch(/^This day is already On/);
  });
  it("a regularised day", () => {
    expect(punchFixProblem({ ...ok, cell: { status: "present", regularised: true } })).toBe("This day is regularised: it already counts the full shift.");
  });
  it("a punch already within 2 minutes", () => {
    expect(punchFixProblem({ ...ok, dayPunches: [istAt(d, 541)] })).toBe("There is already a punch at 09:01.");
    expect(punchFixProblem({ ...ok, dayPunches: [istAt(d, 542)] })).toBeNull();
  });
  it("the fixed punch's label comes from its position", () => {
    expect(punchFixLabel(istAt(d, 540), [])).toBe("In");
    expect(punchFixLabel(istAt(d, 1050), [istAt(d, 540)])).toBe("Out");
    expect(punchFixLabel(istAt(d, 540), [istAt(d, 1050)])).toBe("In");
    expect(punchFixLabel(istAt(d, 840), [istAt(d, 540), istAt(d, 780), istAt(d, 1050)])).toBe("In");
  });
  it("a fix is never a day entry", () => {
    expect(isDayEntryType("punch_fix")).toBe(false);
  });
});
