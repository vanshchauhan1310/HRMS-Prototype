import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Smartphone } from "lucide-react";
import { cancelHrCode, requestHrCode, resendHrCode, verifyHrCode } from "@/app/actions/auth";
import { AuthShell } from "@/components/auth";
import { Field, Flash } from "@/components/ui";
import { db } from "@/db";
import { challengeInfo } from "@/lib/ops-otp";
import { maskEmail, maskMobile } from "@/lib/otp";
import { readParams, type SearchParams } from "@/lib/params";
import { currentTenant, getHr, readOtpPending } from "@/lib/session";

const SSO_ERRORS: Record<string, string> = {
  expired: "The link from ROQIT expired. Click HRMS in ROQIT again.",
  used: "That link was already used. Click HRMS in ROQIT again.",
  "no-access": "Your ROQIT account has no HRMS access. Ask your HR Admin to add your email.",
  invalid: "The link from ROQIT isn't valid. Click HRMS in ROQIT again.",
  off: "Sign-in from ROQIT is not on for your company. Sign in with a code below.",
};

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await getHr()) redirect("/");
  const tenant = await currentTenant();
  const q = await readParams(searchParams);
  const sso = q("sso");
  // Code step while a "code sent" cookie for this tenant is live.
  const pending = await readOtpPending("hr", tenant.id);
  const sent = pending && (await challengeInfo(db, { challengeId: pending.c, audience: "hr", tenantId: tenant.id }));
  const sentTo = sent ? (sent.channel === "email" ? maskEmail(sent.identifier) : maskMobile(sent.identifier)) : null;
  return (
    <AuthShell eyebrow={tenant.name}>
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.03em]">Welcome back</h1>
      <p className="mt-1.5 mb-7 text-[13.5px] text-muted-foreground">
        Sign in to <span className="font-semibold text-foreground">{tenant.name}</span>. From ROQIT, the <span className="font-semibold text-foreground">HRMS</span> button signs you in
        directly.
      </p>
      <Flash ok={q("ok")} err={q("err") ?? (sso ? (SSO_ERRORS[sso] ?? SSO_ERRORS.invalid) : undefined)} />
      {sentTo ? (
        <>
          <p className="mb-4 text-[13.5px]">
            We sent a code to <span className="font-semibold">{sentTo}</span>
          </p>
          <form action={verifyHrCode} className="space-y-4">
            <Field label="6-digit code">
              <input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                autoFocus
                className="input h-10 tracking-[0.3em]"
              />
            </Field>
            <button className="btn-primary h-10 w-full text-[14px]">
              Sign in
              <ArrowRight aria-hidden className="size-4" />
            </button>
          </form>
          <div className="mt-4 flex items-center justify-between text-[13px]">
            <form action={resendHrCode}>
              <button className="font-medium text-primary hover:underline">Send a new code</button>
            </form>
            <form action={cancelHrCode}>
              <button className="text-muted-foreground hover:underline">Use a different email or mobile</button>
            </form>
          </div>
        </>
      ) : (
        <form action={requestHrCode} className="space-y-4">
          <Field label="Work email or mobile">
            <input name="identifier" type="text" autoComplete="username" required placeholder="you@company.com or 98xxxxxxxx" className="input h-10" />
          </Field>
          <button className="btn-primary h-10 w-full text-[14px]">
            Send code
            <ArrowRight aria-hidden className="size-4" />
          </button>
        </form>
      )}
      <Link href="/m/login" className="mt-8 flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 text-[13px] shadow-card transition hover:border-border-strong">
        <span className="grid size-9 place-items-center rounded-lg bg-primary-soft text-primary">
          <Smartphone aria-hidden className="size-[18px]" />
        </span>
        <span className="flex-1">
          <span className="block font-semibold">Employee?</span>
          <span className="block text-xs text-muted-foreground">Open the phone app with your mobile number</span>
        </span>
        <ArrowRight aria-hidden className="size-4 text-muted-foreground" />
      </Link>
    </AuthShell>
  );
}
