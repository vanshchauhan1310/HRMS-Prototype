// REQ-010 (HR users linked to their own employee record) and REQ-011 (HR "Apply leave").
import { describe, expect, it } from "vitest";
import { applyLeaveProblem } from "./ops-attendance";
import { assertNotOwnRecord, Forbidden, isOwnRecord, OWN_CHANGE } from "./scope";

describe("REQ-010 #6 isOwnRecord", () => {
  it("true only for the user's own linked record", () => {
    expect(isOwnRecord({ employeeId: "e1" }, "e1")).toBe(true);
    expect(isOwnRecord({ employeeId: "e1" }, "e2")).toBe(false);
  });
  it("false when the user has no link", () => {
    expect(isOwnRecord({ employeeId: null }, "e1")).toBe(false);
    expect(isOwnRecord({}, "e1")).toBe(false);
    expect(isOwnRecord({ employeeId: null }, null)).toBe(false);
  });
  it("assertNotOwnRecord refuses one's own record with the given message", () => {
    expect(() => assertNotOwnRecord({ employeeId: "e1" }, "e1", OWN_CHANGE)).toThrow(Forbidden);
    expect(() => assertNotOwnRecord({ employeeId: "e1" }, "e1", OWN_CHANGE)).toThrow("Ask another HR user to change your own record.");
    expect(() => assertNotOwnRecord({ employeeId: "e1" }, "e2", OWN_CHANGE)).not.toThrow();
  });
});

describe("REQ-010 #1 userInput: the Employee record field", () => {
  const base = { email: "x@ardee.example", name: "Test User", role: "unit_hr", unitId: null, active: true };
  it("is optional and blank by default", async () => {
    const { userInput } = await import("./ops-settings");
    expect(userInput.safeParse(base).data?.employeeCode).toBe("");
  });
  it("is trimmed", async () => {
    const { userInput } = await import("./ops-settings");
    expect(userInput.safeParse({ ...base, employeeCode: "  AE1004 " }).data?.employeeCode).toBe("AE1004");
  });
  it("refuses an over-long ID", async () => {
    const { userInput } = await import("./ops-settings");
    expect(userInput.safeParse({ ...base, employeeCode: "X".repeat(21) }).success).toBe(false);
  });
});

describe("REQ-011 #1 applyLeaveProblem", () => {
  const today = "2026-12-16";
  const ok = { from: "2026-12-20", to: "2026-12-21", note: "Family function" };
  it("accepts a good input", () => {
    expect(applyLeaveProblem(ok, today)).toBeNull();
  });
  it("needs a note of 3+ letters", () => {
    expect(applyLeaveProblem({ ...ok, note: " ab " }, today)).toMatch(/at least 3 letters/);
  });
  it("needs valid dates in order", () => {
    expect(applyLeaveProblem({ ...ok, from: "2026-13-01" }, today)).toBe("Pick the dates.");
    expect(applyLeaveProblem({ ...ok, from: "2026-12-22", to: "2026-12-21" }, today)).toBe("The end date is before the start date.");
  });
  it("covers at most 62 days", () => {
    expect(applyLeaveProblem({ ...ok, from: "2026-12-20", to: "2027-02-19" }, today)).toBeNull(); // 62 days
    expect(applyLeaveProblem({ ...ok, from: "2026-12-20", to: "2027-02-20" }, today)).toMatch(/at most 62 days/);
  });
  it("goes back at most 30 days", () => {
    expect(applyLeaveProblem({ ...ok, from: "2026-11-16", to: "2026-11-16" }, today)).toBeNull();
    expect(applyLeaveProblem({ ...ok, from: "2026-11-15", to: "2026-11-15" }, today)).toBe("For a date more than 30 days back, use the attendance day page.");
  });
});
