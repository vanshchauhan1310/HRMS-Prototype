import { describe, expect, it } from "vitest";
import type { Category, LeaveType } from "@/db/schema";
import { breakdown, countLeaveDays, credited, leaveYearLabel, leaveYearOf, leaveYearRange, leaveChoice, typesFor, type Breakdown, type LeaveFacts } from "./leave";
import { weekday } from "./time";

const sundayOff = (d: string) => weekday(d) === 0;

describe("leave year", () => {
  it("starts in the tenant's start month", () => {
    expect(leaveYearOf("2026-12-14", 1)).toBe(2026);
    expect(leaveYearOf("2027-02-10", 4)).toBe(2026);
    expect(leaveYearOf("2026-04-01", 4)).toBe(2026);
    expect(leaveYearOf("2026-03-31", 4)).toBe(2025);
    expect(leaveYearRange(2026, 4)).toEqual({ from: "2026-04-01", to: "2027-03-31" });
    expect(leaveYearRange(2026, 1)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(leaveYearLabel(2026, 4)).toBe("2026–27");
    expect(leaveYearLabel(2026, 1)).toBe("2026");
  });
});

describe("credited days", () => {
  const CL = { daysPerYear: 7, accrual: "yearly" as const };
  const PL = { daysPerYear: 15, accrual: "monthly" as const };
  it("yearly: the full year at the start", () => {
    expect(credited(CL, 2026, 1, "2020-01-01", "2026-01-01")).toBe(7);
    expect(credited(CL, 2026, 1, "2020-01-01", "2025-12-31")).toBe(0);
  });
  it("yearly: part of the year for someone who joined during it, in half days", () => {
    expect(credited(CL, 2026, 1, "2026-07-15", "2026-08-01")).toBe(3.5); // Jul–Dec = 6 months
    expect(credited(CL, 2026, 1, "2026-10-01", "2026-10-01")).toBe(1.5); // 3 months = 1.75 → 1.5
    expect(credited(CL, 2026, 1, "2027-01-05", "2026-12-14")).toBe(0);
  });
  it("monthly: a twelfth for each month started, up to the date", () => {
    expect(credited(PL, 2026, 1, "2020-01-01", "2026-03-10")).toBe(3.75);
    expect(credited(PL, 2026, 1, "2020-01-01", "2027-06-01")).toBe(15);
    expect(credited(PL, 2026, 1, "2026-11-13", "2026-12-14")).toBe(2.5);
    expect(credited(PL, 2026, 4, "2020-01-01", "2026-05-20")).toBe(2.5); // Apr + May
  });
  it("a type with no days a year credits nothing", () => {
    expect(credited({ daysPerYear: 0, accrual: "yearly" }, 2026, 1, null, "2026-06-01")).toBe(0);
  });
});

describe("counting leave days", () => {
  it("weekly offs and holidays inside a leave don't count", () => {
    expect(countLeaveDays("2026-12-12", "2026-12-14", sundayOff)).toBe(2); // Sat, (Sun), Mon
    const hol = new Set(["2026-12-25"]);
    expect(countLeaveDays("2026-12-24", "2026-12-26", (d) => sundayOff(d) || hol.has(d))).toBe(2);
  });
});

describe("balance", () => {
  const CL: Breakdown["type"] = { id: "cl", code: "CL", name: "Casual leave", paid: true, daysPerYear: 7, accrual: "yearly", carryForwardMax: 0 };
  const PL: Breakdown["type"] = { id: "pl", code: "PL", name: "Paid leave", paid: true, daysPerYear: 15, accrual: "monthly", carryForwardMax: 10 };
  const facts = (over: Partial<LeaveFacts> = {}): LeaveFacts => ({
    startMonth: 1,
    firstYear: 2025,
    joiningDate: "2020-01-01",
    openings: new Map(),
    leaves: [],
    isOff: sundayOff,
    ...over,
  });

  it("opening + credited − taken; pending is held back from what's available", () => {
    const f = facts({
      leaves: [
        { typeId: "cl", from: "2026-03-02", to: "2026-03-03", status: "approved", entryId: "a" },
        { typeId: "cl", from: "2026-06-05", to: "2026-06-05", status: "pending", entryId: "b" },
      ],
    });
    const b = breakdown(CL, 2026, "2026-06-01", f);
    expect(b).toMatchObject({ opening: 0, credited: 7, taken: 2, pending: 1, balance: 5, available: 4, tracked: true });
    expect(breakdown(CL, 2026, "2026-06-01", f, "b").pending).toBe(0);
  });
  it("a Sunday inside an approved leave isn't taken", () => {
    const f = facts({ leaves: [{ typeId: "cl", from: "2026-12-12", to: "2026-12-14", status: "approved", entryId: "a" }] });
    expect(breakdown(CL, 2026, "2026-12-14", f).taken).toBe(2);
  });
  it("unused days carry forward, up to the type's maximum", () => {
    const f = facts({ leaves: [{ typeId: "pl", from: "2025-05-05", to: "2025-05-07", status: "approved", entryId: "a" }] });
    const b = breakdown(PL, 2026, "2026-02-15", f);
    expect(b.opening).toBe(10); // 15 − 3 = 12, capped at 10
    expect(b.credited).toBe(2.5);
    expect(b.balance).toBe(12.5);
  });
  it("HR's opening overrides the carry-forward", () => {
    const f = facts({ openings: new Map([["pl|2026", 4]]) });
    expect(breakdown(PL, 2026, "2026-01-10", f).opening).toBe(4);
  });
  it("nothing carries from before the tenant started", () => {
    expect(breakdown(PL, 2026, "2026-01-10", facts({ firstYear: 2026 })).opening).toBe(0);
  });
  it("a type that keeps no balance is not tracked", () => {
    const LWP = { ...CL, id: "lwp", code: "LWP", daysPerYear: 0, paid: false };
    expect(breakdown(LWP, 2026, "2026-06-01", facts()).tracked).toBe(false);
  });
});

describe("which leave types a category gets", () => {
  const type = (id: string, categoryIds: string[], active = true) => ({ id, categoryIds, active }) as LeaveType;
  const types = [type("pl", ["reg"]), type("lwp", []), type("old", [], false)];
  it("none when the category has no leave", () => {
    expect(typesFor(types, { id: "reg", leave: false } as Category)).toEqual([]);
  });
  it("the types listing the category, plus those for every category", () => {
    expect(typesFor(types, { id: "reg", leave: true } as Category).map((t) => t.id)).toEqual(["pl", "lwp"]);
    expect(typesFor(types, { id: "ot", leave: true } as Category).map((t) => t.id)).toEqual(["lwp"]);
  });
});

describe("leaveChoice (REQ-009): typed with a balance, or plain leave", () => {
  const type = (id: string, categoryIds: string[], active = true) => ({ id, categoryIds, active }) as LeaveType;
  const types = [type("pl", ["reg"]), type("old", [], false)];
  const reg = { id: "reg", leave: true } as Category;
  it("typed when leave is on and types apply to the category", () => {
    const c = leaveChoice({ leave: true }, reg, types);
    expect(c.kind).toBe("typed");
    expect(c.kind === "typed" && c.types.map((t) => t.id)).toEqual(["pl"]);
  });
  it("plain when the leave switch is off", () => {
    expect(leaveChoice({ leave: false }, reg, types)).toEqual({ kind: "plain" });
  });
  it("plain for a category with leave = false", () => {
    expect(leaveChoice({ leave: true }, { id: "reg", leave: false } as Category, types)).toEqual({ kind: "plain" });
  });
  it("plain for a category no active type matches", () => {
    expect(leaveChoice({ leave: true }, { id: "contract", leave: true } as Category, types)).toEqual({ kind: "plain" });
    expect(leaveChoice({ leave: true }, undefined, types)).toEqual({ kind: "plain" });
  });
});
