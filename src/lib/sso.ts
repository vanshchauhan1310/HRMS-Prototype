// ROQIT → HRMS single sign-on (plan section 6).
// roqit-api signs a 60-second token for a logged-in ROQIT user; HRMS checks it once.
import { randomBytes } from "node:crypto";
import { sign, unsign } from "./signed";

export const SSO_TTL_SECONDS = 60;

export interface SsoPayload {
  email: string;
  /** HRMS tenant slug */
  tenant: string;
  nonce: string;
  /** Expiry, seconds since epoch */
  exp: number;
}

export function makeSsoToken(email: string, tenant: string, secret: string, nowMs = Date.now()): string {
  const payload: SsoPayload = {
    email: email.trim().toLowerCase(),
    tenant,
    nonce: randomBytes(16).toString("base64url"),
    exp: Math.floor(nowMs / 1000) + SSO_TTL_SECONDS,
  };
  return sign(payload, secret);
}

export type SsoCheck = { ok: true; payload: SsoPayload } | { ok: false; reason: "bad-signature" | "expired" | "wrong-tenant" | "malformed" };

/** Signature, expiry and tenant. The one-time nonce is checked against the database by the caller. */
export function checkSsoToken(token: string, secret: string, expectedTenant: string, nowMs = Date.now()): SsoCheck {
  const p = unsign<SsoPayload>(token, secret);
  if (!p) return { ok: false, reason: "bad-signature" };
  if (typeof p.email !== "string" || typeof p.tenant !== "string" || typeof p.nonce !== "string" || typeof p.exp !== "number") {
    return { ok: false, reason: "malformed" };
  }
  if (p.exp * 1000 < nowMs) return { ok: false, reason: "expired" };
  if (p.exp * 1000 > nowMs + (SSO_TTL_SECONDS + 5) * 1000) return { ok: false, reason: "malformed" };
  if (p.tenant !== expectedTenant) return { ok: false, reason: "wrong-tenant" };
  return { ok: true, payload: p };
}
