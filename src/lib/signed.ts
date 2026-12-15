// Small signed tokens: base64url(JSON) + "." + base64url(HMAC-SHA256).
// Used for the session cookies and for the ROQIT single sign-on token.
import { createHmac, timingSafeEqual } from "node:crypto";

export function sign(payload: object, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function unsign<T>(token: string | undefined | null, secret: string): T | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1), "base64url");
  const expected = createHmac("sha256", secret).update(body).digest();
  if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function secretFromEnv(name: "SESSION_SECRET" | "SSO_SECRET"): string {
  const v = process.env[name];
  if (!v || v.length < 32) throw new Error(`${name} is missing or too short`);
  return v;
}
