import { describe, expect, it } from "vitest";
import { checkFence, distanceM } from "./geo";
import { hashPassword, verifyPassword } from "./password";
import { allowedUnitIds, assertUnit, Forbidden, pickUnits } from "./scope";
import { sign } from "./signed";
import { checkSsoToken, makeSsoToken } from "./sso";
import { tenantSlugFromHost } from "./tenant-host";
import { addDays, hhmm, istAt, istDate, istMinutes, istStart, monthDays, parseHhmm, shiftMonth, weekday } from "./time";

describe("India time", () => {
  it("IST midnight is 18:30 UTC the day before", () => {
    expect(istStart("2026-11-10").toISOString()).toBe("2026-11-09T18:30:00.000Z");
  });
  it("a punch at 00:10 IST belongs to that IST day", () => {
    const d = new Date("2026-11-09T18:40:00Z");
    expect(istDate(d)).toBe("2026-11-10");
    expect(istMinutes(d)).toBe(10);
    expect(hhmm(istAt("2026-11-10", 17 * 60 + 35))).toBe("17:35");
  });
  it("months and days", () => {
    expect(monthDays("2026-02")).toHaveLength(28);
    expect(monthDays("2028-02")).toHaveLength(29);
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(weekday("2026-12-13")).toBe(0);
    expect(parseHhmm("9:05")).toBe(545);
    expect(parseHhmm("24:00")).toBeNull();
  });
});

describe("phone geofence", () => {
  const site = { lat: 18.6862, lng: 73.0352, radiusM: 400 };
  it("about 111 m per 0.001° of latitude", () => {
    expect(Math.round(distanceM(18.6862, 73.0352, 18.6872, 73.0352))).toBe(111);
  });
  it("inside the radius passes, outside fails", () => {
    expect(checkFence(site, { lat: 18.6872, lng: 73.0352 }).inside).toBe(true);
    const far = checkFence(site, { lat: 18.7, lng: 73.0352 });
    expect(far.inside).toBe(false);
    expect(far.distanceM).toBeGreaterThan(1500);
  });
});

describe("unit scope", () => {
  const units = ["u1", "u2", "u5"];
  it("HR Admin sees every unit; Unit HR only theirs", () => {
    expect(allowedUnitIds({ role: "hr_admin", unitId: null }, units)).toEqual(units);
    expect(allowedUnitIds({ role: "unit_hr", unitId: "u2" }, units)).toEqual(["u2"]);
  });
  it("a Unit HR whose unit is not in this tenant sees nothing", () => {
    expect(allowedUnitIds({ role: "unit_hr", unitId: "other-tenant-unit" }, units)).toEqual([]);
    expect(allowedUnitIds({ role: "unit_hr", unitId: null }, units)).toEqual([]);
  });
  it("asking for another unit is refused", () => {
    expect(() => assertUnit(["u2"], "u1")).toThrow(Forbidden);
    expect(() => pickUnits(["u2"], "u1")).toThrow(Forbidden);
    expect(pickUnits(["u2"], "all")).toEqual(["u2"]);
  });
});

describe("tenant from host", () => {
  it("reads <slug>.localhost and <slug>.hrms.<domain>", () => {
    expect(tenantSlugFromHost("demo.localhost:3100", "ardee")).toBe("demo");
    expect(tenantSlugFromHost("ardee-engineering.hrms.roqit.com", "x")).toBe("ardee-engineering");
  });
  it("falls back for plain hosts", () => {
    expect(tenantSlugFromHost("127.0.0.1:3100", "ardee-engineering")).toBe("ardee-engineering");
    expect(tenantSlugFromHost("localhost:3100", "ardee-engineering")).toBe("ardee-engineering");
    expect(tenantSlugFromHost(null, "f")).toBe("f");
  });
});

describe("passwords", () => {
  it("hash and check", () => {
    const h = hashPassword("s3cret!");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("s3cret!", h)).toBe(true);
    expect(verifyPassword("wrong", h)).toBe(false);
    expect(verifyPassword("x", null)).toBe(false);
    expect(verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("ROQIT single sign-on token", () => {
  const secret = "a".repeat(40);
  const now = Date.parse("2026-12-14T06:00:00Z");
  it("a fresh token for the right tenant passes", () => {
    const r = checkSsoToken(makeSsoToken("Admin@Ardee.example", "ardee-engineering", secret, now), secret, "ardee-engineering", now + 5000);
    expect(r.ok && r.payload.email).toBe("admin@ardee.example");
  });
  it("expires after 60 seconds", () => {
    const t = makeSsoToken("a@b.c", "ardee-engineering", secret, now);
    expect(checkSsoToken(t, secret, "ardee-engineering", now + 61_000)).toEqual({ ok: false, reason: "expired" });
  });
  it("refuses another tenant, another secret and edited tokens", () => {
    const t = makeSsoToken("a@b.c", "ardee-engineering", secret, now);
    expect(checkSsoToken(t, secret, "demo", now)).toEqual({ ok: false, reason: "wrong-tenant" });
    expect(checkSsoToken(t, "b".repeat(40), "ardee-engineering", now)).toEqual({ ok: false, reason: "bad-signature" });
    const [body, mac] = t.split(".");
    const edited = Buffer.from(Buffer.from(body, "base64url").toString().replace("a@b.c", "x@b.c")).toString("base64url");
    expect(checkSsoToken(`${edited}.${mac}`, secret, "ardee-engineering", now).ok).toBe(false);
  });
  it("refuses a token that claims a long life", () => {
    const t = sign({ email: "a@b.c", tenant: "ardee-engineering", nonce: "n", exp: Math.floor(now / 1000) + 3600 }, secret);
    expect(checkSsoToken(t, secret, "ardee-engineering", now)).toEqual({ ok: false, reason: "malformed" });
  });
});
