// REQ-004: platform console sign-in by email code. One block per criterion that can be unit-tested.
import { describe, expect, it } from "vitest";
import type { DbOrTx } from "@/db";
import { platformAudit as platformAuditTable } from "@/db/schema";
import { platformAudit } from "./audit";
import { issueOtpWith, verifyOtpWith, type IssueInput, type OtpStore } from "./ops-otp";
import { capture, memStore } from "./otp-mem-store";
import { consoleSender, type OtpSender } from "./otp-delivery";
import { normaliseEmail, PLATFORM_KEY, type OtpAudience } from "./otp";
import { UserError } from "./scope";

const PEPPER = "p".repeat(40);
const T = new Date("2026-12-15T10:00:00Z");
const sec = (n: number) => new Date(T.getTime() + n * 1000);
const OPS = "ops@roqit.example";

/** What requestPlatformCode issues: no tenant, audience "platform", by email. */
const platformInput = (identifier: string, subject: string | null): IssueInput => ({
  audience: "platform",
  tenantId: null,
  identifier,
  channel: "email",
  subject,
});

async function issue(store: OtpStore, sender: OtpSender, now: Date, input: IssueInput) {
  const r = await issueOtpWith(store, { pepper: PEPPER, sender, now }, input);
  if (r.send) await r.send();
  return r.challengeId;
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(UserError);
    return (e as Error).message;
  }
  throw new Error("expected a refusal");
}

const verifyAs = (store: OtpStore, challengeId: string, code: string, audience: OtpAudience, tenantId: string | null, at = sec(10)) =>
  verifyOtpWith(store, { pepper: PEPPER, now: at }, { challengeId, audience, tenantId, code });

describe("#1 the dev log line for a platform code", () => {
  it("reads audience=platform tenant=platform channel=email", async () => {
    const { store } = memStore();
    const lines: string[] = [];
    await issue(store, consoleSender((l) => lines.push(l)), T, platformInput(OPS, "a-1"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[otp-dev\] audience=platform tenant=platform channel=email to=ops@roqit\.example code=\d{6}$/);
  });
});

describe("#3 unknown or inactive email, and bad input", () => {
  it("unknown: a row is stored the same way, nothing is sent, and no code verifies", async () => {
    const { store, rows } = memStore();
    const { sent, sender } = capture();
    const id = await issue(store, sender, T, platformInput("nobody@roqit.example", null));
    expect(rows).toHaveLength(1);
    expect(sent).toHaveLength(0);
    expect((await verifyAs(store, id, "123456", "platform", null)).ok).toBe(false);
  });
  it("the same cooldown message for a real and an unknown email", async () => {
    const { store } = memStore();
    const { sender } = capture();
    await issue(store, sender, T, platformInput(OPS, "a-1"));
    await issue(store, sender, T, platformInput("nobody@roqit.example", null));
    const real = await refusal(issue(store, sender, sec(20), platformInput(OPS, "a-1")));
    expect(await refusal(issue(store, sender, sec(20), platformInput("nobody@roqit.example", null)))).toBe(real);
  });
  it("only emails are accepted (no mobiles for platform staff)", () => {
    expect(normaliseEmail("  Ops@Roqit.Example ")).toBe(OPS);
    expect(normaliseEmail("9000009001")).toBeNull();
    expect(normaliseEmail("ops")).toBeNull();
  });
});

describe("#4 platform codes: no tenant, and never cross audiences", () => {
  it("the row has tenant_id null and audience platform; the pending cookie key is 'platform'", async () => {
    const { store, rows } = memStore();
    const { sender } = capture();
    await issue(store, sender, T, platformInput(OPS, "a-1"));
    expect(rows[0].tenantId).toBeNull();
    expect(rows[0].audience).toBe("platform");
    expect(PLATFORM_KEY).toBe("platform");
  });
  it("a platform code can't verify as an HR or employee code, in any tenant", async () => {
    const { store } = memStore();
    const { sent, sender } = capture();
    const id = await issue(store, sender, T, platformInput(OPS, "a-1"));
    const code = sent[0].code;
    for (const audience of ["hr", "emp"] as const) {
      expect((await verifyAs(store, id, code, audience, null)).ok).toBe(false);
      expect((await verifyAs(store, id, code, audience, "t-1")).ok).toBe(false);
    }
    expect((await verifyAs(store, id, code, "platform", "t-1")).ok).toBe(false);
    expect(await verifyAs(store, id, code, "platform", null)).toEqual({ ok: true, subjectId: "a-1" });
  });
  it("an HR or employee code can't verify here", async () => {
    for (const audience of ["hr", "emp"] as const) {
      const { store } = memStore();
      const { sent, sender } = capture();
      const id = await issue(store, sender, T, { audience, tenantId: "t-1", identifier: OPS, channel: "email", subject: "u-1" });
      expect((await verifyAs(store, id, sent[0].code, "platform", null)).ok).toBe(false);
    }
  });
});

describe("#5 wrong codes, cooldown and limits as for HR", () => {
  it("after 5 wrong tries the right code fails", async () => {
    const { store, rows } = memStore();
    const { sent, sender } = capture();
    const id = await issue(store, sender, T, platformInput(OPS, "a-1"));
    const code = sent[0].code;
    const wrong = code === "999999" ? "999998" : "999999";
    for (let i = 0; i < 5; i++) expect(await verifyAs(store, id, wrong, "platform", null)).toEqual({ ok: false, reason: "wrong-code" });
    expect(rows[0].attempts).toBe(5);
    expect((await verifyAs(store, id, code, "platform", null)).ok).toBe(false);
  });
  it("cooldown, then the 6th code in 15 minutes is refused", async () => {
    const { store } = memStore();
    const { sender } = capture();
    await issue(store, sender, T, platformInput(OPS, "a-1"));
    expect(await refusal(issue(store, sender, sec(1), platformInput(OPS, "a-1")))).toBe("Wait 59 seconds before asking for a new code.");
    for (let i = 1; i < 5; i++) await issue(store, sender, sec(i * 61), platformInput(OPS, "a-1"));
    expect(await refusal(issue(store, sender, sec(5 * 61), platformInput(OPS, "a-1")))).toBe("Too many codes. Try again in a few minutes.");
  });
});

describe("#6 platformAudit", () => {
  it("writes one platform_audit row with the admin, the action and the details", async () => {
    const calls: { table: unknown; values: unknown }[] = [];
    const fake = { insert: (table: unknown) => ({ values: async (values: unknown) => void calls.push({ table, values }) }) } as unknown as DbOrTx;
    await platformAudit(fake, { id: "a-1", name: "ROQIT Ops" }, { action: "login", details: { via: "otp", channel: "email" } });
    expect(calls).toEqual([
      { table: platformAuditTable, values: { actorId: "a-1", actorName: "ROQIT Ops", action: "login", details: { via: "otp", channel: "email" } } },
    ]);
  });
});
