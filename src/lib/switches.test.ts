import { describe, expect, it } from "vitest";
import { handshakeText, parseAttlog } from "./devices";
import { entitledFromRows, FEATURES, keyChain, resolveFeatures, type EntitlementState } from "./features";
import { DEFAULT_SETTINGS, readSettings } from "./tenant-settings";
import { isPlatformHost, requestHost, tenantSlugFromHost } from "./tenant-host";

const rows = (o: Record<string, boolean | EntitlementState>) =>
  new Map<string, EntitlementState>(Object.entries(o).map(([k, v]) => [k, typeof v === "boolean" ? { enabled: v, expiresAt: null } : v]));

describe("feature switches (same rules as ROQIT's entitlements)", () => {
  it("a dotted key's chain is every level", () => {
    expect(keyChain("leave.requests")).toEqual(["leave", "leave.requests"]);
    expect(keyChain("overtime")).toEqual(["overtime"]);
  });
  it("no row = the key's default", () => {
    const f = resolveFeatures(rows({}));
    expect(f["employee-app"]).toBe(true);
    expect(f.leave).toBe(false);
    expect(f["employee-app.checkin"]).toBe(false);
  });
  it("an explicit off row switches off a default-on key, and everything under it", () => {
    const r = rows({ "employee-app": false, "employee-app.checkin": true });
    expect(entitledFromRows(r, "employee-app")).toBe(false);
    expect(entitledFromRows(r, "employee-app.checkin")).toBe(false);
  });
  it("a child is on only when its parent is on too", () => {
    expect(entitledFromRows(rows({ "leave.requests": true }), "leave.requests")).toBe(false);
    expect(entitledFromRows(rows({ leave: true, "leave.requests": true }), "leave.requests")).toBe(true);
    expect(entitledFromRows(rows({ leave: true }), "leave.requests")).toBe(false);
  });
  it("an unknown key is off, even with a row", () => {
    expect(entitledFromRows(rows({}), "payroll")).toBe(false);
    expect(entitledFromRows(rows({ payroll: true }), "payroll")).toBe(false);
  });
  it("an expired row counts as off", () => {
    const now = new Date("2026-12-14T06:00:00Z");
    expect(entitledFromRows(rows({ overtime: { enabled: true, expiresAt: new Date("2026-12-01T00:00:00Z") } }), "overtime", now)).toBe(false);
    expect(entitledFromRows(rows({ overtime: { enabled: true, expiresAt: new Date("2027-01-01T00:00:00Z") } }), "overtime", now)).toBe(true);
  });
  it("missed-punch fixes: in the catalog after regularisation, off by default, off when employee-app is off (REQ-019 #2)", () => {
    const keys = FEATURES.map((f) => f.key as string);
    expect(keys.indexOf("employee-app.punch-fix")).toBe(keys.indexOf("employee-app.regularise") + 1);
    expect(resolveFeatures(rows({}))["employee-app.punch-fix"]).toBe(false);
    expect(entitledFromRows(rows({ "employee-app.punch-fix": true }), "employee-app.punch-fix")).toBe(true);
    expect(entitledFromRows(rows({ "employee-app": false, "employee-app.punch-fix": true }), "employee-app.punch-fix")).toBe(false);
  });
  it("every catalog key resolves, and every child's parent is in the catalog", () => {
    const keys = new Set<string>(FEATURES.map((f) => f.key));
    expect(Object.keys(resolveFeatures(rows({})))).toHaveLength(FEATURES.length);
    for (const k of keys) for (const level of keyChain(k)) expect(keys.has(level)).toBe(true);
  });
});

describe("tenant settings", () => {
  it("missing or bad values fall back to the defaults, key by key", () => {
    expect(readSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(readSettings({ otMinMinutes: 45, otStepMinutes: "x", leaveYearStartMonth: 13 })).toEqual({ otMinMinutes: 45, otStepMinutes: 30, leaveYearStartMonth: 1, regularisePerWeek: 1, punchFixPerWeek: 2, graceMin: 10 });
    expect(readSettings({ leaveYearStartMonth: 4 }).leaveYearStartMonth).toBe(4);
    expect(readSettings(null).graceMin).toBe(10);
    expect(readSettings({ graceMin: 15 }).graceMin).toBe(15);
    expect(readSettings({ graceMin: 121 }).graceMin).toBe(10);
    expect(readSettings({ graceMin: "x" }).graceMin).toBe(10);
  });
  it("missed-punch fixes a week: default 2, 1–7 (REQ-019 #3)", () => {
    expect(readSettings({}).punchFixPerWeek).toBe(2);
    expect(readSettings({ punchFixPerWeek: 0 }).punchFixPerWeek).toBe(2);
    expect(readSettings({ punchFixPerWeek: 8 }).punchFixPerWeek).toBe(2);
    expect(readSettings({ punchFixPerWeek: "x" }).punchFixPerWeek).toBe(2);
    expect(readSettings({ punchFixPerWeek: 3 }).punchFixPerWeek).toBe(3);
  });
});

describe("hosts", () => {
  it("the platform console answers only off a tenant's host", () => {
    expect(isPlatformHost("127.0.0.1:3100")).toBe(true);
    expect(isPlatformHost("localhost:3100")).toBe(true);
    expect(isPlatformHost("admin.localhost:3100")).toBe(true);
    expect(isPlatformHost("admin.hrms.roqit.com")).toBe(true);
    expect(isPlatformHost("ardee-engineering.localhost:3100")).toBe(false);
    expect(isPlatformHost("demo.hrms.roqit.com")).toBe(false);
  });
  it("the browser host wins over the internal one (server action redirects)", () => {
    const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
    expect(requestHost(h({ host: "localhost:3100", "x-forwarded-host": "demo.localhost:3100" }))).toBe("demo.localhost:3100");
    expect(requestHost(h({ host: "demo.localhost:3100" }))).toBe("demo.localhost:3100");
    expect(requestHost(h({ host: "x", "x-forwarded-host": "a.hrms.roqit.com, proxy" }))).toBe("a.hrms.roqit.com");
  });
  it("the tenant comes from the host name", () => {
    expect(tenantSlugFromHost("demo.localhost:3100", "x")).toBe("demo");
    expect(tenantSlugFromHost("ardee.hrms.roqit.com", "x")).toBe("ardee");
    expect(tenantSlugFromHost("127.0.0.1:3100", "fallback")).toBe("fallback");
  });
});

describe("face devices (ADMS push)", () => {
  it("reads PIN and India time from each ATTLOG line, and keeps bad lines apart", () => {
    const { lines, bad } = parseAttlog("AE1001\t2026-12-14 09:02:33\t0\t15\t0\t0\r\n\nnot a punch\nAE1002\t2026-13-01 09:00:00\t0\nAE1003\t2026-12-14 25:10:00\t0\n");
    expect(lines).toHaveLength(1);
    expect(lines[0].pin).toBe("AE1001");
    expect(lines[0].at.toISOString()).toBe("2026-12-14T03:32:33.000Z");
    expect(bad).toHaveLength(3);
  });
  it("the handshake names the device and sets India time", () => {
    const t = handshakeText("AE-U1-FACE01");
    expect(t).toContain("GET OPTION FROM: AE-U1-FACE01");
    expect(t).toContain("TimeZone=330");
  });
});
