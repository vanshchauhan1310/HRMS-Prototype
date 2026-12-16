// REQ-002: HR sign-in by OTP. The pure parts; the screens and DB steps are checked by hand.
import { describe, expect, it } from "vitest";
import { identifierKind, maskEmail, maskMobile, optionalMobile, sameMobile } from "./otp";

describe("REQ-002 #1–#3 identifier step", () => {
  it("work email and mobiles in any accepted form are accepted; anything else is not", () => {
    expect(identifierKind("admin@ardee.example")).toBe("email");
    expect(identifierKind("9000009001")).toBe("mobile");
    expect(identifierKind("+91 90000 09001")).toBe("mobile");
    expect(identifierKind("admin")).toBeNull();
    expect(identifierKind("12345")).toBeNull();
  });
  it("the code step names the identifier masked", () => {
    expect(maskEmail("admin@ardee.example")).toBe("ad***@ardee.example");
    expect(maskMobile("+919000009001")).toBe("+91 ******9001");
  });
});

describe("REQ-002 #2 matching an HR user by mobile", () => {
  const rows = [
    { id: "a", mobile: "+919000009001" },
    { id: "b", mobile: "9000009002" },
    { id: "c", mobile: "" },
  ];
  it("compares normalised forms", () => {
    expect(sameMobile(rows, "+919000009001").map((r) => r.id)).toEqual(["a"]);
    expect(sameMobile(rows, "+919000009002").map((r) => r.id)).toEqual(["b"]);
  });
  it("an empty mobile never matches", () => {
    expect(sameMobile(rows, "")).toEqual([]);
    expect(sameMobile(rows, "+919999999999")).toEqual([]);
  });
});

describe("REQ-002 #9 the HR user Mobile field", () => {
  it("empty stays empty", () => expect(optionalMobile("  ")).toBe(""));
  it("normalised", () => {
    expect(optionalMobile("9000009001")).toBe("+919000009001");
    expect(optionalMobile("+91 90000-09001")).toBe("+919000009001");
  });
  it("invalid is null", () => {
    expect(optionalMobile("12345")).toBeNull();
    expect(optionalMobile("abc")).toBeNull();
  });
});

describe("REQ-002 #9 userInput schema", () => {
  const base = { email: "x@ardee.example", name: "Test User", role: "unit_hr", unitId: null, active: true };
  it("normalises the mobile", async () => {
    const { userInput } = await import("./ops-settings");
    const p = userInput.safeParse({ ...base, mobile: "90000 09009" });
    expect(p.success && p.data.mobile).toBe("+919000009009");
  });
  it("optional", async () => {
    const { userInput } = await import("./ops-settings");
    expect(userInput.safeParse({ ...base, mobile: "" }).data?.mobile).toBe("");
    expect(userInput.safeParse(base).data?.mobile).toBe("");
  });
  it("refuses an invalid mobile with a clear message", async () => {
    const { userInput } = await import("./ops-settings");
    const p = userInput.safeParse({ ...base, mobile: "12345" });
    expect(p.success).toBe(false);
    expect(p.error?.issues[0].message).toMatch(/^Mobile:/);
  });
});
