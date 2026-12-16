// One-time sign-in codes: the pure rules (REQ-001). No database, no Next.js.
// The DB side is in ./ops-otp.ts and delivery in ./otp-delivery.ts.
// A code is never logged or stored in the clear: only its HMAC (hashCode) is kept.
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

export const CODE_DIGITS = 6;
/** A code is valid for 5 minutes. */
export const CODE_TTL_MS = 5 * 60 * 1000;
/** At most 5 wrong tries per code. */
export const MAX_ATTEMPTS = 5;
/** 60 seconds before a new code can be asked for. */
export const RESEND_COOLDOWN_SEC = 60;
/** At most 5 codes per identifier in any 15 minutes. */
export const ISSUE_WINDOW_MS = 15 * 60 * 1000;
export const MAX_CODES_PER_WINDOW = 5;
/** The "code sent" cookie lives 10 minutes. */
export const PENDING_MAX_AGE_SEC = 10 * 60;

export type OtpAudience = "hr" | "emp" | "platform";
export type OtpChannel = "email" | "sms";
/** The tenant key used for platform codes and cookies, which have no tenant. */
export const PLATFORM_KEY = "platform";

/** A 6-digit code, leading zeros kept. */
export function generateCode(): string {
  return randomInt(0, 10 ** CODE_DIGITS)
    .toString()
    .padStart(CODE_DIGITS, "0");
}

/** `audience:tenantId-or-"platform":identifier`: a code only ever matches where it was issued. */
export function otpScope(audience: OtpAudience, tenantId: string | null, identifier: string): string {
  return `${audience}:${tenantId ?? PLATFORM_KEY}:${identifier}`;
}

/** HMAC-SHA256 hex of the scope and code, keyed by the pepper. */
export function hashCode(pepper: string, scope: string, code: string): string {
  return createHmac("sha256", pepper).update(`${scope}\n${code}`).digest("hex");
}

export function codeMatches(pepper: string, scope: string, code: string, hash: string): boolean {
  const a = Buffer.from(hashCode(pepper, scope, code), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface ChallengeState {
  expiresAt: Date;
  attempts: number;
  consumedAt: Date | null;
  subjectId: string | null;
}

export type ChallengeFailure = "expired" | "used" | "too-many-tries" | "wrong-code" | "no-account";
export type ChallengeResult = "ok" | ChallengeFailure;

/** Precedence: used, too-many-tries, expired, no-account, wrong-code. */
export function checkChallenge(ch: ChallengeState, codeOk: boolean, now: Date): ChallengeResult {
  if (ch.consumedAt) return "used";
  if (ch.attempts >= MAX_ATTEMPTS) return "too-many-tries";
  if (now.getTime() > ch.expiresAt.getTime()) return "expired";
  if (ch.subjectId === null) return "no-account";
  if (!codeOk) return "wrong-code";
  return "ok";
}

export type IssueCheck = { ok: true } | { ok: false; reason: "cooldown"; retryAfterSec: number } | { ok: false; reason: "limit" };

/** Whether a new code may be issued, from the creation times of the identifier's recent codes. */
export function canIssue(times: Date[], now: Date): IssueCheck {
  const t = now.getTime();
  const newest = times.reduce((m, d) => Math.max(m, d.getTime()), -Infinity);
  const age = t - newest;
  if (age < RESEND_COOLDOWN_SEC * 1000) {
    return { ok: false, reason: "cooldown", retryAfterSec: Math.max(1, Math.ceil((RESEND_COOLDOWN_SEC * 1000 - age) / 1000)) };
  }
  const recent = times.filter((d) => t - d.getTime() < ISSUE_WINDOW_MS).length;
  if (recent >= MAX_CODES_PER_WINDOW) return { ok: false, reason: "limit" };
  return { ok: true };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trimmed and lower-cased, or null when it isn't an email. */
export function normaliseEmail(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  return EMAIL.test(v) ? v : null;
}

/** `+91XXXXXXXXXX` for Indian numbers (10 digits, 91…, 0…); `+digits` kept as given; else null. */
export function normaliseMobile(raw: string): string | null {
  const v = raw.trim().replace(/[\s\-()]/g, "");
  if (/^\d{10}$/.test(v)) return `+91${v}`;
  if (/^91\d{10}$/.test(v)) return `+${v}`;
  if (/^0\d{10}$/.test(v)) return `+91${v.slice(1)}`;
  if (/^\+\d{8,15}$/.test(v)) return v;
  return null;
}

export function identifierKind(raw: string): "email" | "mobile" | null {
  if (raw.includes("@")) return normaliseEmail(raw) ? "email" : null;
  return normaliseMobile(raw) ? "mobile" : null;
}

/** `ad***@ardee.example` */
export function maskEmail(email: string): string {
  const v = email.trim().toLowerCase();
  const at = v.lastIndexOf("@");
  if (at < 1) return "***";
  const local = v.slice(0, at);
  const keep = local.length > 2 ? 2 : 1;
  return `${local.slice(0, keep)}***${v.slice(at)}`;
}

/** `+91 ******0001` */
export function maskMobile(mobile: string): string {
  const v = normaliseMobile(mobile) ?? mobile.replace(/[^\d+]/g, "");
  const last = v.slice(-4);
  if (v.startsWith("+91") && v.length === 13) return `+91 ******${last}`;
  return `${"*".repeat(Math.max(0, v.length - 4))}${last}`;
}

/** What the signed "code sent" cookie carries: challenge id, kind, tenant key, expiry (epoch seconds). */
export interface OtpPending {
  c: string;
  k: OtpAudience;
  t: string;
  exp: number;
}

export function checkPending(p: Partial<OtpPending> | null | undefined, kind: OtpAudience, tenantKey: string, now: Date): p is OtpPending {
  return (
    !!p &&
    typeof p.c === "string" &&
    p.c.length > 0 &&
    p.k === kind &&
    p.t === tenantKey &&
    typeof p.exp === "number" &&
    p.exp * 1000 > now.getTime()
  );
}

/** The rows whose stored mobile, normalised, equals the given normalised mobile. Stored forms may differ ("9000009001" vs "+91 90000 09001"). */
export function sameMobile<T extends { mobile: string }>(rows: T[], mobile: string): T[] {
  return rows.filter((r) => r.mobile !== "" && normaliseMobile(r.mobile) === mobile);
}

/** An optional mobile from a form: '' stays '', otherwise normalised; null when it isn't a mobile. */
export function optionalMobile(raw: string): string | null {
  const v = raw.trim();
  return v === "" ? "" : normaliseMobile(v);
}

// ── Employee mobiles (REQ-003) ──────────────────────────────────────

/** Whether an employee can sign in on the phone with this stored mobile: not empty, and accepted by `normaliseMobile`. */
export function hasUsableMobile(mobile: string | null | undefined): boolean {
  return !!mobile && normaliseMobile(mobile) !== null;
}

export interface MobileOwner {
  code: string;
  mobile: string;
  active: boolean;
}

/**
 * Active employees who share a normalised mobile, as groups of Employee IDs (each group has 2+).
 * With `touched`, only groups that include one of those Employee IDs: an old clash elsewhere doesn't block a save.
 * Empty and unusable mobiles never clash.
 */
export function mobileClashes(rows: MobileOwner[], touched?: Iterable<string>): { mobile: string; codes: string[] }[] {
  const byMobile = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.active) continue;
    const m = normaliseMobile(r.mobile ?? "");
    if (!m) continue;
    const list = byMobile.get(m) ?? [];
    if (!list.includes(r.code)) list.push(r.code);
    byMobile.set(m, list);
  }
  const only = touched ? new Set(touched) : null;
  return [...byMobile]
    .filter(([, codes]) => codes.length > 1 && (!only || codes.some((c) => only.has(c))))
    .map(([mobile, codes]) => ({ mobile, codes: [...codes].sort() }));
}

/** The refusal for the first clash. */
export function mobileClashMessage(clashes: { mobile: string; codes: string[] }[]): string | null {
  const c = clashes[0];
  if (!c) return null;
  return `Mobile ${c.mobile} is on more than one active employee: ${c.codes.join(", ")}. Each employee needs their own mobile to sign in on the phone.`;
}
