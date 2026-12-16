// REQ-001: OTP core. One block per acceptance criterion where it can be unit-tested.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canIssue,
  checkChallenge,
  checkPending,
  codeMatches,
  generateCode,
  hashCode,
  identifierKind,
  maskEmail,
  maskMobile,
  MAX_ATTEMPTS,
  normaliseEmail,
  normaliseMobile,
  otpScope,
  type ChallengeState,
  type OtpAudience,
} from "./otp";
import { assertOtpDeliveryConfig, consoleSender, getSender, type OtpSender } from "./otp-delivery";
import { issueOtpWith, verifyOtpWith, type IssueInput, type OtpStore } from "./ops-otp";
import { capture, memStore } from "./otp-mem-store";
import { UserError } from "./scope";

const PEPPER = "p".repeat(40);
const T = new Date("2026-12-15T10:00:00Z");
const sec = (n: number) => new Date(T.getTime() + n * 1000);

describe("#1 generateCode", () => {
  it("always gives 6 digits, leading zeros kept", () => {
    for (let i = 0; i < 1000; i++) expect(generateCode()).toMatch(/^\d{6}$/);
  });
  it("uses crypto.randomInt, not Math.random", async () => {
    const spy = vi.spyOn(Math, "random");
    generateCode();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    const crypto = await import("node:crypto");
    vi.resetModules();
    vi.doMock("node:crypto", async () => ({ ...crypto, randomInt: () => 42 }));
    const { generateCode: g } = await import("./otp");
    expect(g()).toBe("000042");
    vi.doUnmock("node:crypto");
    vi.resetModules();
  });
});

describe("#2 hashCode", () => {
  const scope = otpScope("hr", "t-1", "admin@ardee.example");
  it("is HMAC-SHA256 hex, stable, and changes with pepper, scope or code", () => {
    const h = hashCode(PEPPER, scope, "123456");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashCode(PEPPER, scope, "123456")).toBe(h);
    expect(hashCode("q".repeat(40), scope, "123456")).not.toBe(h);
    expect(hashCode(PEPPER, otpScope("emp", "t-1", "admin@ardee.example"), "123456")).not.toBe(h);
    expect(hashCode(PEPPER, otpScope("platform", null, "admin@ardee.example"), "123456")).not.toBe(h);
    expect(hashCode(PEPPER, scope, "123457")).not.toBe(h);
    expect(h).not.toContain("123456");
  });
  it("scope is audience:tenant-or-platform:identifier", () => {
    expect(otpScope("hr", "t-1", "a@b.co")).toBe("hr:t-1:a@b.co");
    expect(otpScope("platform", null, "a@b.co")).toBe("platform:platform:a@b.co");
  });
});

describe("#3 codeMatches", () => {
  it("true for the right code, false for a wrong one or a bad hash", () => {
    const scope = otpScope("emp", "t-1", "+919000000001");
    const h = hashCode(PEPPER, scope, "004321");
    expect(codeMatches(PEPPER, scope, "004321", h)).toBe(true);
    expect(codeMatches(PEPPER, scope, "004322", h)).toBe(false);
    expect(codeMatches(PEPPER, scope, "004321", "abc")).toBe(false);
  });
});

describe("#4 checkChallenge", () => {
  const live: ChallengeState = { expiresAt: sec(300), attempts: 0, consumedAt: null, subjectId: "s-1" };
  it("ok", () => expect(checkChallenge(live, true, T)).toBe("ok"));
  it("used beats everything", () =>
    expect(checkChallenge({ expiresAt: sec(-1), attempts: 9, consumedAt: T, subjectId: null }, false, T)).toBe("used"));
  it("too-many-tries beats expired", () =>
    expect(checkChallenge({ ...live, attempts: MAX_ATTEMPTS, expiresAt: sec(-1) }, true, T)).toBe("too-many-tries"));
  it("expired beats no-account", () => expect(checkChallenge({ ...live, expiresAt: sec(-1), subjectId: null }, true, T)).toBe("expired"));
  it("not expired at exactly expiresAt", () => expect(checkChallenge({ ...live, expiresAt: T }, true, T)).toBe("ok"));
  it("no-account beats wrong-code", () => expect(checkChallenge({ ...live, subjectId: null }, false, T)).toBe("no-account"));
  it("wrong-code", () => expect(checkChallenge({ ...live, attempts: 4 }, false, T)).toBe("wrong-code"));
});

describe("#5 canIssue", () => {
  it("ok with no codes", () => expect(canIssue([], T)).toEqual({ ok: true }));
  it("cooldown when the newest is under 60 s old", () =>
    expect(canIssue([sec(-500), sec(-20)], T)).toEqual({ ok: false, reason: "cooldown", retryAfterSec: 40 }));
  it("ok at exactly 60 s", () => expect(canIssue([sec(-60)], T)).toEqual({ ok: true }));
  it("limit when 5 fall in the last 15 minutes", () =>
    expect(canIssue([sec(-800), sec(-600), sec(-400), sec(-200), sec(-100)], T)).toEqual({ ok: false, reason: "limit" }));
  it("older than 15 minutes don't count", () =>
    expect(canIssue([sec(-1000), sec(-600), sec(-400), sec(-200), sec(-100)], T)).toEqual({ ok: true }));
});

describe("#6 normalising", () => {
  it("emails: trimmed and lower-cased", () => {
    expect(normaliseEmail("  Admin@Ardee.Example ")).toBe("admin@ardee.example");
    expect(normaliseEmail("not-an-email")).toBeNull();
  });
  it("mobiles", () => {
    expect(normaliseMobile("9000009001")).toBe("+919000009001");
    expect(normaliseMobile("+91 90000 09001")).toBe("+919000009001");
    expect(normaliseMobile("919000009001")).toBe("+919000009001");
    expect(normaliseMobile("09000009001")).toBe("+919000009001");
    expect(normaliseMobile("(900) 000-9001")).toBe("+919000009001");
    expect(normaliseMobile("+44 20 7946 0958")).toBe("+442079460958");
    expect(normaliseMobile("12345")).toBeNull();
    expect(normaliseMobile("90000x9001")).toBeNull();
    expect(normaliseMobile("")).toBeNull();
  });
  it("identifierKind", () => {
    expect(identifierKind("ops@roqit.example")).toBe("email");
    expect(identifierKind("+91 90000 00001")).toBe("mobile");
    expect(identifierKind("AE1001")).toBeNull();
    expect(identifierKind("a@b")).toBeNull();
  });
});

describe("#7 masking", () => {
  it("email", () => {
    expect(maskEmail("admin@ardee.example")).toBe("ad***@ardee.example");
    expect(maskEmail("a@x.co")).toBe("a***@x.co");
  });
  it("mobile", () => {
    expect(maskMobile("+919000000001")).toBe("+91 ******0001");
    expect(maskMobile("9000000001")).toBe("+91 ******0001");
    expect(maskMobile("+442079460958")).not.toContain("2079");
  });
});

describe("#8 checkPending", () => {
  const p = { c: "id-1", k: "hr" as const, t: "t-1", exp: Math.floor(T.getTime() / 1000) + 600 };
  it("valid when kind and tenant match and not expired", () => expect(checkPending(p, "hr", "t-1", T)).toBe(true));
  it("wrong kind", () => expect(checkPending(p, "emp", "t-1", T)).toBe(false));
  it("wrong tenant", () => expect(checkPending(p, "hr", "t-2", T)).toBe(false));
  it("expired", () => expect(checkPending(p, "hr", "t-1", sec(601))).toBe(false));
  it("missing", () => expect(checkPending(null, "hr", "t-1", T)).toBe(false));
});

describe("#9 / #16 assertOtpDeliveryConfig", () => {
  const local = { OTP_PEPPER: PEPPER, OTP_DELIVERY: "console" };
  it("passes for the local compose env", () => expect(() => assertOtpDeliveryConfig({ ...local, COOKIE_SECURE: "0", NODE_ENV: "production" })).not.toThrow());
  it("missing pepper", () => expect(() => assertOtpDeliveryConfig({ OTP_DELIVERY: "console" })).toThrow(/OTP_PEPPER/));
  it("short pepper", () => expect(() => assertOtpDeliveryConfig({ ...local, OTP_PEPPER: "x".repeat(31) })).toThrow(/OTP_PEPPER/));
  it("no provider and OTP_DELIVERY not console", () => expect(() => assertOtpDeliveryConfig({ OTP_PEPPER: PEPPER })).toThrow(/OTP_DELIVERY/));
  it("unknown OTP_DELIVERY value (#16), without echoing it", () => {
    expect(() => assertOtpDeliveryConfig({ ...local, OTP_DELIVERY: "carrier-pigeon" })).toThrow(/OTP_DELIVERY/);
    expect(() => assertOtpDeliveryConfig({ ...local, OTP_DELIVERY: "carrier-pigeon" })).not.toThrow(/pigeon/);
  });
  it("console in production: HRMS_ENV=production", () =>
    expect(() => assertOtpDeliveryConfig({ ...local, HRMS_ENV: "production" })).toThrow(/OTP_DELIVERY=console/));
  it("console in production: COOKIE_SECURE=1", () =>
    expect(() => assertOtpDeliveryConfig({ ...local, COOKIE_SECURE: "1" })).toThrow(/OTP_DELIVERY=console/));
  it("never puts the pepper in the message", () => {
    try {
      assertOtpDeliveryConfig({ ...local, HRMS_ENV: "production" });
    } catch (e) {
      expect(String(e)).not.toContain(PEPPER);
    }
  });
  it("getSender picks the console sender from OTP_DELIVERY", async () => {
    const lines: string[] = [];
    await getSender(local, (l) => lines.push(l)).send({ channel: "sms", to: "+919000000001", code: "111111", audience: "emp", tenantLabel: "ardee" });
    expect(lines).toHaveLength(1);
  });
});

describe("#11 console sender", () => {
  it("writes exactly one line, no pepper", async () => {
    const lines: string[] = [];
    await consoleSender((l) => lines.push(l)).send({
      channel: "email",
      to: "admin@ardee.example",
      code: "012345",
      audience: "hr",
      tenantLabel: "ardee-engineering",
    });
    expect(lines).toEqual(["[otp-dev] audience=hr tenant=ardee-engineering channel=email to=admin@ardee.example code=012345"]);
    expect(lines.join("")).not.toContain(PEPPER);
  });
});

// ── #12, #13, #15: issueOtp / verifyOtp logic over an in-memory store ──

const hrInput = (identifier: string, subject: string | null): IssueInput => ({
  audience: "hr",
  tenantId: "t-1",
  identifier,
  channel: "email",
  subject,
});

async function issue(store: OtpStore, sender: OtpSender, now: Date, input: IssueInput) {
  const r = await issueOtpWith(store, { pepper: PEPPER, sender, now }, input);
  if (r.send) await r.send();
  return r.challengeId;
}

async function refusalMessage(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(UserError);
    return (e as Error).message;
  }
  throw new Error("expected a refusal");
}

describe("#12 issueOtp", () => {
  it("stores only the hash, 5-minute expiry, and sends to a real account", async () => {
    const { store, rows } = memStore();
    const { sent, sender } = capture();
    const id = await issue(store, sender, T, hrInput("admin@ardee.example", "u-1"));
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(id);
    expect(rows[0].expiresAt).toEqual(sec(300));
    expect(sent).toHaveLength(1);
    expect(Object.values(rows[0]).map(String)).not.toContain(sent[0].code);
    expect(rows[0].codeHash).toBe(hashCode(PEPPER, otpScope("hr", "t-1", "admin@ardee.example"), sent[0].code));
  });

  it("unknown account: row stored, nothing sent, id returned", async () => {
    const { store, rows } = memStore();
    const { sent, sender } = capture();
    const id = await issue(store, sender, T, hrInput("nobody@ardee.example", null));
    expect(id).toBeTruthy();
    expect(rows).toHaveLength(1);
    expect(sent).toHaveLength(0);
  });

  it("same cooldown message for unknown and real identifiers", async () => {
    const { store } = memStore();
    const { sender } = capture();
    await issue(store, sender, T, hrInput("admin@ardee.example", "u-1"));
    await issue(store, sender, T, hrInput("nobody@ardee.example", null));
    const real = await refusalMessage(issue(store, sender, sec(20), hrInput("admin@ardee.example", "u-1")));
    const unknown = await refusalMessage(issue(store, sender, sec(20), hrInput("nobody@ardee.example", null)));
    expect(real).toBe("Wait 40 seconds before asking for a new code.");
    expect(unknown).toBe(real);
  });

  it("6th code in 15 minutes is refused, for unknown identifiers too", async () => {
    for (const subject of ["u-1", null]) {
      const { store } = memStore();
      const { sender } = capture();
      for (let i = 0; i < 5; i++) await issue(store, sender, sec(i * 61), hrInput("x@ardee.example", subject));
      expect(await refusalMessage(issue(store, sender, sec(5 * 61), hrInput("x@ardee.example", subject)))).toBe(
        "Too many codes. Try again in a few minutes.",
      );
    }
  });

  it("marks earlier unused codes consumed; limits are per audience and tenant", async () => {
    const { store, rows } = memStore();
    const { sender } = capture();
    await issue(store, sender, T, hrInput("admin@ardee.example", "u-1"));
    await issue(store, sender, sec(61), hrInput("admin@ardee.example", "u-1"));
    expect(rows[0].consumedAt).toEqual(sec(61));
    expect(rows[1].consumedAt).toBeNull();
    // Another tenant, same identifier, within the cooldown: allowed.
    await issue(store, sender, sec(62), { ...hrInput("admin@ardee.example", "u-9"), tenantId: "t-2" });
    expect(rows[1].consumedAt).toBeNull();
  });
});

describe("#13 verifyOtp", () => {
  async function setup(subject: string | null = "u-1") {
    const m = memStore();
    const c = capture();
    const id = await issue(m.store, c.sender, T, hrInput("admin@ardee.example", subject));
    const verify = (code: string, at = sec(10), over: Partial<{ audience: OtpAudience; tenantId: string | null }> = {}) =>
      verifyOtpWith(m.store, { pepper: PEPPER, now: at }, { challengeId: id, audience: "hr", tenantId: "t-1", code, ...over });
    return { ...m, code: c.sent[0]?.code ?? "000000", verify };
  }
  const wrong = (code: string) => (code === "999999" ? "999998" : "999999");

  it("right code gives the subject; a second submit is used", async () => {
    const { code, verify } = await setup();
    expect(await verify(code)).toEqual({ ok: true, subjectId: "u-1" });
    expect(await verify(code)).toEqual({ ok: false, reason: "used" });
  });

  it("wrong code increments attempts; after 5 the right code fails", async () => {
    const { code, verify, rows } = await setup();
    for (let i = 0; i < 5; i++) expect(await verify(wrong(code))).toEqual({ ok: false, reason: "wrong-code" });
    expect(rows[0].attempts).toBe(5);
    expect(await verify(code)).toEqual({ ok: false, reason: "too-many-tries" });
  });

  it("expired after 5 minutes", async () => {
    const { code, verify } = await setup();
    expect(await verify(code, sec(301))).toEqual({ ok: false, reason: "expired" });
  });

  it("scoped by audience and tenant", async () => {
    const { code, verify } = await setup();
    expect((await verify(code, sec(10), { tenantId: "t-2" })).ok).toBe(false);
    expect((await verify(code, sec(10), { audience: "emp" })).ok).toBe(false);
    expect((await verify(code, sec(10), { audience: "platform", tenantId: null })).ok).toBe(false);
    expect(await verify(code)).toEqual({ ok: true, subjectId: "u-1" });
  });

  it("unknown account: no-account, attempts still counted", async () => {
    const { verify, rows } = await setup(null);
    expect(await verify("123456")).toEqual({ ok: false, reason: "no-account" });
    expect(rows[0].attempts).toBe(1);
  });

  it("parallel wrong guesses: at most 5 are compared, the rest are too-many-tries", async () => {
    const { code, verify, rows } = await setup();
    const results = await Promise.all(Array.from({ length: 12 }, () => verify(wrong(code))));
    expect(results.filter((r) => !r.ok && r.reason === "wrong-code")).toHaveLength(MAX_ATTEMPTS);
    expect(results.filter((r) => !r.ok && r.reason === "too-many-tries")).toHaveLength(12 - MAX_ATTEMPTS);
    expect(rows[0].attempts).toBe(MAX_ATTEMPTS);
    expect(await verify(code)).toEqual({ ok: false, reason: "too-many-tries" });
  });

  it("parallel guesses on an unknown account are capped the same way", async () => {
    const { verify, rows } = await setup(null);
    const results = await Promise.all(Array.from({ length: 12 }, () => verify("123456")));
    expect(results.filter((r) => !r.ok && r.reason === "no-account")).toHaveLength(MAX_ATTEMPTS);
    expect(rows[0].attempts).toBe(MAX_ATTEMPTS);
  });

  it("the 5th try may still be the right code", async () => {
    const { code, verify } = await setup();
    for (let i = 0; i < 4; i++) await verify(wrong(code));
    expect(await verify(code)).toEqual({ ok: true, subjectId: "u-1" });
  });

  it("two parallel submits of the right code: only one wins", async () => {
    const { code, verify } = await setup();
    const results = await Promise.all([verify(code), verify(code)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });
});

describe("#15 no code in any output except the console sender", () => {
  afterEach(() => vi.restoreAllMocks());
  it("issue and verify write nothing to the console and never put the code in an error", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const out = vi.spyOn(process.stdout, "write");
    const { store } = memStore();
    const { sent, sender } = capture(); // a non-console sender stub
    const id = await issue(store, sender, T, hrInput("admin@ardee.example", "u-1"));
    const code = sent[0].code;
    await verifyOtpWith(store, { pepper: PEPPER, now: sec(5) }, { challengeId: id, audience: "hr", tenantId: "t-1", code: "999999" });
    const msg = await refusalMessage(issue(store, sender, sec(6), hrInput("admin@ardee.example", "u-1")));
    await verifyOtpWith(store, { pepper: PEPPER, now: sec(7) }, { challengeId: id, audience: "hr", tenantId: "t-1", code });
    const logged = [...spies, out].flatMap((s) => s.mock.calls.map((c) => c.map(String).join(" "))).join("\n");
    expect(logged).not.toContain(code);
    expect(msg).not.toContain(code);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});
