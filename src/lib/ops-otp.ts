// Issuing and checking one-time sign-in codes against the database (REQ-001).
// Rules are in ./otp.ts, delivery in ./otp-delivery.ts. Nothing here logs, throws or returns the code.
import { and, eq, gt, isNull, lt, lte, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db";
import { otpCodes, tenants } from "@/db/schema";
import {
  canIssue,
  checkChallenge,
  codeMatches,
  CODE_TTL_MS,
  generateCode,
  hashCode,
  ISSUE_WINDOW_MS,
  MAX_ATTEMPTS,
  otpScope,
  PLATFORM_KEY,
  type ChallengeFailure,
  type OtpAudience,
  type OtpChannel,
} from "./otp";
import { getSender, otpPepper, type OtpSender } from "./otp-delivery";
import { UserError } from "./scope";

export interface IssueInput {
  audience: OtpAudience;
  /** Null only for the platform console */
  tenantId: string | null;
  /** Already normalised (normaliseEmail / normaliseMobile) */
  identifier: string;
  channel: OtpChannel;
  /** The account the code signs in; null when nothing matched (no code is sent, but a row is stored the same way) */
  subject: string | null;
}

export interface VerifyInput {
  challengeId: string;
  audience: OtpAudience;
  tenantId: string | null;
  code: string;
}

export type VerifyResult = { ok: true; subjectId: string } | { ok: false; reason: ChallengeFailure };

export interface StoredChallenge {
  id: string;
  identifier: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  consumedAt: Date | null;
  subjectId: string | null;
}

/** The storage the OTP flow needs. drizzleOtpStore is the real one; tests use an in-memory one. */
export interface OtpStore {
  /** Serialises issuing for one identifier (no-op where not needed). */
  lock(scope: string): Promise<void>;
  recentTimes(audience: OtpAudience, tenantId: string | null, identifier: string, since: Date): Promise<Date[]>;
  consumeEarlier(audience: OtpAudience, tenantId: string | null, identifier: string, now: Date): Promise<void>;
  insert(row: Omit<StoredChallenge, "id" | "attempts" | "consumedAt"> & { audience: OtpAudience; tenantId: string | null; channel: OtpChannel; createdAt: Date }): Promise<string>;
  load(id: string, audience: OtpAudience, tenantId: string | null): Promise<StoredChallenge | null>;
  /**
   * Counts one try, atomically, before the code is compared: only if the code is unused and under the try limit.
   * Returns the new attempts count, or undefined when no try is left (or it was used meanwhile).
   */
  claimAttempt(id: string): Promise<number | undefined>;
  /** Sets consumed_at only if still unused and within the try limit (this try already counted); returns the subject, or undefined if another submit won. */
  consume(id: string, now: Date): Promise<{ subjectId: string | null } | undefined>;
  tenantLabel(tenantId: string | null): Promise<string>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const tenantIs = (tenantId: string | null) => (tenantId === null ? isNull(otpCodes.tenantId) : eq(otpCodes.tenantId, tenantId));

export function drizzleOtpStore(db: DbOrTx): OtpStore {
  const same = (audience: OtpAudience, tenantId: string | null, identifier: string) =>
    and(eq(otpCodes.audience, audience), tenantIs(tenantId), eq(otpCodes.identifier, identifier));
  return {
    async lock(scope) {
      await db.execute(sql`select pg_advisory_xact_lock(hashtext(${scope}))`);
    },
    async recentTimes(audience, tenantId, identifier, since) {
      const rows = await db
        .select({ at: otpCodes.createdAt })
        .from(otpCodes)
        .where(and(same(audience, tenantId, identifier), gt(otpCodes.createdAt, since)));
      return rows.map((r) => r.at);
    },
    async consumeEarlier(audience, tenantId, identifier, now) {
      await db
        .update(otpCodes)
        .set({ consumedAt: now })
        .where(and(same(audience, tenantId, identifier), isNull(otpCodes.consumedAt)));
    },
    async insert(row) {
      const [r] = await db.insert(otpCodes).values(row).returning({ id: otpCodes.id });
      return r.id;
    },
    async load(id, audience, tenantId) {
      if (!UUID.test(id)) return null;
      const [r] = await db
        .select({
          id: otpCodes.id,
          identifier: otpCodes.identifier,
          codeHash: otpCodes.codeHash,
          expiresAt: otpCodes.expiresAt,
          attempts: otpCodes.attempts,
          consumedAt: otpCodes.consumedAt,
          subjectId: otpCodes.subjectId,
        })
        .from(otpCodes)
        .where(and(eq(otpCodes.id, id), eq(otpCodes.audience, audience), tenantIs(tenantId)));
      return r ?? null;
    },
    async claimAttempt(id) {
      const [r] = await db
        .update(otpCodes)
        .set({ attempts: sql`${otpCodes.attempts} + 1` })
        .where(and(eq(otpCodes.id, id), isNull(otpCodes.consumedAt), lt(otpCodes.attempts, MAX_ATTEMPTS)))
        .returning({ attempts: otpCodes.attempts });
      return r?.attempts;
    },
    async consume(id, now) {
      const [r] = await db
        .update(otpCodes)
        .set({ consumedAt: now })
        .where(and(eq(otpCodes.id, id), isNull(otpCodes.consumedAt), lte(otpCodes.attempts, MAX_ATTEMPTS)))
        .returning({ subjectId: otpCodes.subjectId });
      return r;
    },
    async tenantLabel(tenantId) {
      if (tenantId === null) return PLATFORM_KEY;
      const [t] = await db.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId));
      return t?.slug ?? tenantId;
    },
  };
}

function refusal(check: ReturnType<typeof canIssue>): UserError | null {
  if (check.ok) return null;
  if (check.reason === "cooldown") return new UserError(`Wait ${check.retryAfterSec} seconds before asking for a new code.`);
  return new UserError("Too many codes. Try again in a few minutes.");
}

/** Stores a new code (hash only) and sends it if there is an account. Same limits and same result either way. */
export async function issueOtpWith(
  store: OtpStore,
  deps: { pepper: string; sender: OtpSender; now: Date },
  input: IssueInput,
): Promise<{ challengeId: string; send: (() => Promise<void>) | null }> {
  const { audience, tenantId, identifier, channel, subject } = input;
  const { now, pepper } = deps;
  const scope = otpScope(audience, tenantId, identifier);
  await store.lock(scope);
  const times = await store.recentTimes(audience, tenantId, identifier, new Date(now.getTime() - ISSUE_WINDOW_MS));
  const refused = refusal(canIssue(times, now));
  if (refused) throw refused;
  await store.consumeEarlier(audience, tenantId, identifier, now);
  const code = generateCode();
  const challengeId = await store.insert({
    audience,
    tenantId,
    identifier,
    channel,
    subjectId: subject,
    codeHash: hashCode(pepper, scope, code),
    expiresAt: new Date(now.getTime() + CODE_TTL_MS),
    createdAt: now,
  });
  // Sent by the caller after the row is committed. Nothing is sent for an unknown account.
  const send =
    subject === null
      ? null
      : async () => deps.sender.send({ channel, to: identifier, code, audience, tenantLabel: await store.tenantLabel(tenantId) });
  return { challengeId, send };
}

export async function verifyOtpWith(store: OtpStore, deps: { pepper: string; now: Date }, input: VerifyInput): Promise<VerifyResult> {
  const { challengeId, audience, tenantId, code } = input;
  const row = await store.load(challengeId, audience, tenantId);
  if (!row) return { ok: false, reason: "expired" };
  // Used, out of tries or expired: no compare, no write.
  const before = checkChallenge(row, false, deps.now);
  if (before === "used" || before === "too-many-tries" || before === "expired") return { ok: false, reason: before };
  // Count the try first, atomically, so parallel guesses can never compare more than MAX_ATTEMPTS codes.
  // Every try counts, for unknown accounts too, so both behave alike.
  const attempts = await store.claimAttempt(row.id);
  if (attempts === undefined) {
    const now = await store.load(challengeId, audience, tenantId);
    return { ok: false, reason: now?.consumedAt ? "used" : "too-many-tries" };
  }
  const codeOk = codeMatches(deps.pepper, otpScope(audience, tenantId, row.identifier), code.trim(), row.codeHash);
  // Judged on the count before this try, as it was when the try was claimed.
  const result = checkChallenge({ ...row, attempts: attempts - 1 }, codeOk, deps.now);
  if (result !== "ok") return { ok: false, reason: result };
  const won = await store.consume(row.id, deps.now);
  if (!won || !won.subjectId) return { ok: false, reason: "used" };
  return { ok: true, subjectId: won.subjectId };
}

/** Issue a code. Throws UserError (with the wait) when the cooldown or limit refuses; returns the challenge id either way. */
export async function issueOtp(db: Db, input: IssueInput): Promise<string> {
  const pepper = otpPepper(process.env);
  const sender = getSender(process.env);
  const { challengeId, send } = await db.transaction((tx) => issueOtpWith(drizzleOtpStore(tx), { pepper, sender, now: new Date() }, input));
  if (send) await send();
  return challengeId;
}

/** issueOtp for server actions: the challenge id, or the refusal message (cooldown, limit) instead of a throw. */
export async function tryIssueOtp(db: Db, input: IssueInput): Promise<{ id: string } | { err: string }> {
  try {
    return { id: await issueOtp(db, input) };
  } catch (e) {
    if (e instanceof UserError) return { err: e.message };
    throw e;
  }
}

/** Check a code. Returns the subject id on success, else the checkChallenge reason. */
export async function verifyOtp(db: Db, input: VerifyInput): Promise<VerifyResult> {
  return verifyOtpWith(drizzleOtpStore(db), { pepper: otpPepper(process.env), now: new Date() }, input);
}

/**
 * Who a pending challenge was for (identifier and channel), scoped by audience and tenant, for the
 * "We sent a code to …" step and for resending. Never returns the code or its hash.
 */
export async function challengeInfo(
  db: DbOrTx,
  input: { challengeId: string; audience: OtpAudience; tenantId: string | null },
): Promise<{ identifier: string; channel: OtpChannel } | null> {
  if (!UUID.test(input.challengeId)) return null;
  const [r] = await db
    .select({ identifier: otpCodes.identifier, channel: otpCodes.channel })
    .from(otpCodes)
    .where(and(eq(otpCodes.id, input.challengeId), eq(otpCodes.audience, input.audience), tenantIs(input.tenantId)));
  return r ?? null;
}
