// Runs once when the server starts. A misconfigured OTP setup stops the server here, with a message
// naming the env var (never its value), instead of failing at the first sign-in.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertOtpDeliveryConfig } = await import("./lib/otp-delivery");
  try {
    assertOtpDeliveryConfig(process.env);
  } catch (e) {
    console.error(`[startup] Refusing to start: ${(e as Error).message}`);
    process.exit(1);
  }
}
