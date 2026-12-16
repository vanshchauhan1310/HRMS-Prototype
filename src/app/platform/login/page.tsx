import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ArrowRight, Lock } from "lucide-react";
import { cancelPlatformCode, requestPlatformCode, resendPlatformCode, verifyPlatformCode } from "@/app/actions/platform";
import { AuthShell } from "@/components/auth";
import { Field, Flash } from "@/components/ui";
import { db } from "@/db";
import { challengeInfo } from "@/lib/ops-otp";
import { maskEmail, PLATFORM_KEY } from "@/lib/otp";
import { readParams, type SearchParams } from "@/lib/params";
import { getPlatformAdmin, readOtpPending } from "@/lib/session";
import { isPlatformHost, requestHost } from "@/lib/tenant-host";

export default async function PlatformLogin({ searchParams }: { searchParams: SearchParams }) {
  if (!isPlatformHost(requestHost(await headers()))) notFound();
  if (await getPlatformAdmin()) redirect("/platform");
  const q = await readParams(searchParams);
  // Code step while a "code sent" cookie for the console is live (REQ-004).
  const pending = await readOtpPending("platform", PLATFORM_KEY);
  const sent = pending && (await challengeInfo(db, { challengeId: pending.c, audience: "platform", tenantId: null }));
  const btn = "btn-primary h-10 w-full bg-foreground text-[14px] hover:bg-foreground/90";
  return (
    <AuthShell eyebrow="Platform console" dark>
      <span className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-foreground px-2.5 py-1 text-[11px] font-semibold tracking-wide text-white uppercase">
        <Lock aria-hidden className="size-3" />
        ROQIT staff only
      </span>
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.03em]">Platform console</h1>
      <p className="mt-1.5 mb-7 text-[13.5px] text-muted-foreground">Create companies, turn their features on or off, and support their HR Admins.</p>
      <Flash ok={q("ok")} err={q("err")} />
      {sent ? (
        <>
          <p className="mb-4 text-[13.5px]">
            We sent a code to <span className="font-semibold">{maskEmail(sent.identifier)}</span>
          </p>
          <form action={verifyPlatformCode} className="space-y-4">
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
            <button className={btn}>
              Sign in
              <ArrowRight aria-hidden className="size-4" />
            </button>
          </form>
          <div className="mt-4 flex items-center justify-between text-[13px]">
            <form action={resendPlatformCode}>
              <button className="font-medium text-foreground hover:underline">Send a new code</button>
            </form>
            <form action={cancelPlatformCode}>
              <button className="text-muted-foreground hover:underline">Use a different email</button>
            </form>
          </div>
        </>
      ) : (
        <form action={requestPlatformCode} className="space-y-4">
          <Field label="Email">
            <input name="email" type="email" autoComplete="username" required className="input h-10" />
          </Field>
          <button className={btn}>
            Send code
            <ArrowRight aria-hidden className="size-4" />
          </button>
        </form>
      )}
    </AuthShell>
  );
}
