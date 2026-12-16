import { describe, expect, it } from "vitest";
import { areaOf, backSteps, parentOf, sameScreen } from "./back";

describe("areaOf", () => {
  it("phone, platform and hr", () => {
    expect(areaOf("/m")).toBe("phone");
    expect(areaOf("/m/leave")).toBe("phone");
    expect(areaOf("/platform")).toBe("platform");
    expect(areaOf("/platform/tenants/x")).toBe("platform");
    expect(areaOf("/")).toBe("hr");
    expect(areaOf("/employees")).toBe("hr");
    expect(areaOf("/media")).toBe("hr");
  });
});

describe("parentOf", () => {
  const id = "0b7c6a8e-1111-4c2d-9e3f-123456789abc";
  it.each([
    ["/", "", null],
    ["/m", "", null],
    ["/platform", "", null],
    ["/login", "", null],
    ["/m/login", "", null],
    ["/platform/login", "", null],
    ["/requests", "", "/"],
    ["/m/leave", "", "/m"],
    [`/platform/tenants/${id}`, "", "/platform"],
    ["/m/attendance/day", "?d=2026-12-03", "/m/attendance?month=2026-12"],
    ["/attendance/day", "?e=x&d=2026-12-03", "/attendance"],
    ["/attendance/at", "", "/attendance"],
    [`/employees/${id}/attendance`, "", `/employees/${id}`],
    [`/employees/${id}`, "", "/employees"],
    ["/employees/new", "", "/employees"],
    ["/settings/rules", "", "/settings"],
    ["/settings", "", "/"],
    ["/leave/requests", "", "/leave"],
    ["/m/requests/new", "?type=leave", "/m/requests"],
  ])("%s%s → %s", (path, search, want) => {
    expect(parentOf(path, search)).toBe(want);
  });
});

describe("sameScreen", () => {
  it("ignores ok and err only", () => {
    expect(sameScreen("/a?x=1", "/a?x=1&ok=Saved")).toBe(true);
    expect(sameScreen("/a?err=no", "/a?ok=yes")).toBe(true);
    expect(sameScreen("/a?x=1", "/a?x=2")).toBe(false);
    expect(sameScreen("/a", "/b")).toBe(false);
  });
});

describe("backSteps", () => {
  const A = "/attendance?unit=u1";
  const B = "/attendance/day?e=1&d=2026-12-03";
  it("[A, B] → 1", () => expect(backSteps([A, B], B)).toBe(1));
  it("[A, B, B?ok=Saved] → 2", () => expect(backSteps([A, B, `${B}&ok=Saved`], `${B}&ok=Saved`)).toBe(2));
  it("[A, B?err=x, B?ok=y] → 2", () => expect(backSteps([A, `${B}&err=x`, `${B}&ok=y`], `${B}&ok=y`)).toBe(2));
  it("[/m/x, /attendance] → 0 (other area)", () => expect(backSteps(["/m/x", "/attendance"], "/attendance")).toBe(0));
  it("[B] → 0", () => expect(backSteps([B], B)).toBe(0));
});
