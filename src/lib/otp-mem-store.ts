// Test support for the OTP flow (REQ-001, REQ-004): an in-memory OtpStore and a sender that keeps what it sends.
// Used by the vitest files only; never imported by the app.
import { MAX_ATTEMPTS, type OtpAudience, type OtpChannel } from "./otp";
import type { OtpMessage, OtpSender } from "./otp-delivery";
import type { OtpStore, StoredChallenge } from "./ops-otp";

interface Row extends StoredChallenge {
  audience: OtpAudience;
  tenantId: string | null;
  channel: OtpChannel;
  createdAt: Date;
}

export function memStore() {
  const rows: Row[] = [];
  let n = 0;
  const same = (r: Row, a: OtpAudience, t: string | null, i: string) => r.audience === a && r.tenantId === t && r.identifier === i;
  const store: OtpStore = {
    async lock() {},
    async recentTimes(a, t, i, since) {
      return rows.filter((r) => same(r, a, t, i) && r.createdAt > since).map((r) => r.createdAt);
    },
    async consumeEarlier(a, t, i, now) {
      for (const r of rows) if (same(r, a, t, i) && !r.consumedAt) r.consumedAt = now;
    },
    async insert(v) {
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      rows.push({ ...v, id, attempts: 0, consumedAt: null });
      return id;
    },
    async load(id, a, t) {
      return rows.find((r) => r.id === id && r.audience === a && r.tenantId === t) ?? null;
    },
    async claimAttempt(id) {
      const r = rows.find((x) => x.id === id);
      if (!r || r.consumedAt || r.attempts >= MAX_ATTEMPTS) return undefined;
      return ++r.attempts;
    },
    async consume(id, now) {
      const r = rows.find((x) => x.id === id);
      if (!r || r.consumedAt || r.attempts > MAX_ATTEMPTS) return undefined;
      r.consumedAt = now;
      return { subjectId: r.subjectId };
    },
    async tenantLabel(t) {
      return t ?? "platform";
    },
  };
  return { store, rows };
}

export function capture() {
  const sent: OtpMessage[] = [];
  const sender: OtpSender = { async send(m) { sent.push(m); } };
  return { sent, sender };
}
