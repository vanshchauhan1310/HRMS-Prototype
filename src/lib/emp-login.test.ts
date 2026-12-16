// REQ-003: employee phone sign-in by mobile OTP. The pure parts; the screens and DB steps are checked by hand.
import { describe, expect, it } from "vitest";
import { hasUsableMobile, maskMobile, mobileClashes, mobileClashMessage, normaliseMobile, sameMobile } from "./otp";

describe("REQ-003 #1 matching an employee by mobile", () => {
  const rows = [
    { id: "ae1001", mobile: "9000000001" },
    { id: "old-form", mobile: "+91 90000 00002" },
    { id: "dashes", mobile: "090000-00003" },
    { id: "none", mobile: "" },
  ];
  it("compares the normalised entered mobile with the normalised stored one", () => {
    expect(sameMobile(rows, normaliseMobile("9000000001")!).map((r) => r.id)).toEqual(["ae1001"]);
    expect(sameMobile(rows, normaliseMobile("+91 90000 00001")!).map((r) => r.id)).toEqual(["ae1001"]);
    expect(sameMobile(rows, normaliseMobile("9000000002")!).map((r) => r.id)).toEqual(["old-form"]);
    expect(sameMobile(rows, normaliseMobile("9000000003")!).map((r) => r.id)).toEqual(["dashes"]);
  });
  it("no match and empty mobiles give nothing", () => {
    expect(sameMobile(rows, normaliseMobile("9000000099")!)).toEqual([]);
    expect(sameMobile(rows, "")).toEqual([]);
  });
  it("the code step names the mobile masked", () => {
    expect(maskMobile("9000000001")).toBe("+91 ******0001");
  });
});

describe("REQ-003 #7 duplicate mobiles among active employees", () => {
  const base = [
    { code: "AE1001", mobile: "9000000001", active: true },
    { code: "AE1002", mobile: "9000000002", active: true },
    { code: "AE1017", mobile: "9000000017", active: false },
    { code: "AE1020", mobile: "", active: true },
    { code: "AE1021", mobile: "", active: true },
  ];
  it("no clash in a clean list; empty mobiles are allowed more than once", () => {
    expect(mobileClashes(base)).toEqual([]);
  });
  it("finds two active employees whose mobiles normalise the same, naming both Employee IDs", () => {
    const rows = [...base, { code: "AE1050", mobile: "+91 90000 00001", active: true }];
    expect(mobileClashes(rows)).toEqual([{ mobile: "+919000000001", codes: ["AE1001", "AE1050"] }]);
    expect(mobileClashMessage(mobileClashes(rows))).toContain("AE1001, AE1050");
  });
  it("an inactive employee's mobile doesn't clash", () => {
    const rows = [...base, { code: "AE1050", mobile: "9000000017", active: true }];
    expect(mobileClashes(rows)).toEqual([]);
  });
  it("import rows that share a mobile with each other clash", () => {
    const rows = [...base, { code: "NEW1", mobile: "9876543210", active: true }, { code: "NEW2", mobile: "09876543210", active: true }];
    expect(mobileClashes(rows, ["NEW1", "NEW2"])).toEqual([{ mobile: "+919876543210", codes: ["NEW1", "NEW2"] }]);
  });
  it("with touched IDs, an old clash elsewhere doesn't block", () => {
    const rows = [...base, { code: "AE1050", mobile: "9000000002", active: true }];
    expect(mobileClashes(rows, ["AE1001"])).toEqual([]);
    expect(mobileClashes(rows, ["AE1050"])).toHaveLength(1);
  });
  it("no message without a clash", () => {
    expect(mobileClashMessage([])).toBeNull();
  });
});

describe("REQ-003 #12/#13 hasUsableMobile", () => {
  it("empty or rejected mobiles are not usable", () => {
    expect(hasUsableMobile("")).toBe(false);
    expect(hasUsableMobile(null)).toBe(false);
    expect(hasUsableMobile("12345")).toBe(false);
    expect(hasUsableMobile("9123456789012")).toBe(false);
  });
  it("any accepted form is usable", () => {
    expect(hasUsableMobile("9000000001")).toBe(true);
    expect(hasUsableMobile("+91 90000 00001")).toBe(true);
    expect(hasUsableMobile("+4915112345678")).toBe(true);
  });
});
