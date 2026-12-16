// How OTP codes reach people (REQ-001). One OtpSender per provider, chosen in getSender() only.
// Adding a real provider (REQ-006) = one OtpSender + one case in getSender + its check in assertOtpDeliveryConfig.
import type { OtpAudience, OtpChannel } from "./otp";

export interface OtpMessage {
  channel: OtpChannel;
  to: string;
  code: string;
  audience: OtpAudience;
  /** Tenant slug, or "platform" */
  tenantLabel: string;
}

export interface OtpSender {
  send(msg: OtpMessage): Promise<void>;
}

type Env = Record<string, string | undefined>;
type LogLine = (line: string) => void;

/** Dev only: writes the code to the app log. The only place in the app that outputs a code. */
export function consoleSender(log: LogLine = (line) => console.log(line)): OtpSender {
  return {
    async send({ channel, to, code, audience, tenantLabel }) {
      log(`[otp-dev] audience=${audience} tenant=${tenantLabel} channel=${channel} to=${to} code=${code}`);
    },
  };
}

/** The OTP_DELIVERY values this build knows. */
export const OTP_DELIVERY_VALUES = ["console"] as const;

/** Production is HRMS_ENV=production or COOKIE_SECURE=1, never NODE_ENV (the local stack runs `next start`). */
export function isProductionEnv(env: Env): boolean {
  return env.HRMS_ENV === "production" || env.COOKIE_SECURE === "1";
}

/** Throws with a message naming the env var (never its value) when OTP can't be used safely. */
export function assertOtpDeliveryConfig(env: Env): void {
  const pepper = env.OTP_PEPPER;
  if (!pepper || pepper.length < 32) {
    throw new Error("OTP_PEPPER is missing or shorter than 32 characters. Run node tools/setup-env.mjs and pass it to the app.");
  }
  const delivery = env.OTP_DELIVERY;
  if (!delivery) {
    throw new Error("OTP_DELIVERY is not set and no OTP email/SMS provider is configured. Set OTP_DELIVERY=console for local dev.");
  }
  if (!(OTP_DELIVERY_VALUES as readonly string[]).includes(delivery)) {
    throw new Error(`OTP_DELIVERY is not a known sender (known: ${OTP_DELIVERY_VALUES.join(", ")}).`);
  }
  if (delivery === "console" && isProductionEnv(env)) {
    throw new Error(
      "OTP_DELIVERY=console writes codes to the log and is refused in production (HRMS_ENV=production or COOKIE_SECURE=1). Configure a real provider.",
    );
  }
}

/** The pepper, after checking the whole OTP config. */
export function otpPepper(env: Env): string {
  assertOtpDeliveryConfig(env);
  return env.OTP_PEPPER!;
}

/** The one place a sender is chosen from OTP_DELIVERY. */
export function getSender(env: Env, log?: LogLine): OtpSender {
  assertOtpDeliveryConfig(env);
  switch (env.OTP_DELIVERY) {
    case "console":
      return consoleSender(log);
    default:
      throw new Error("OTP_DELIVERY is not a known sender.");
  }
}
