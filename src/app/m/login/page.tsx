import Image from "next/image";
import { redirect } from "next/navigation";
import { ArrowRight, Smartphone } from "lucide-react";
import { cancelEmployeeCode, requestEmployeeCode, resendEmployeeCode, verifyEmployeeCode } from "@/app/actions/auth";
import { Field, Flash } from "@/components/ui";
import { db } from "@/db";
import { challengeInfo } from "@/lib/ops-otp";
import { maskMobile } from "@/lib/otp";
import { readParams, type SearchParams } from "@/lib/params";
import { currentTenant, getEmployee, readOtpPending } from "@/lib/session";

export default async function PhoneLoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await getEmployee()) redirect("/m");
  const tenant = await currentTenant();
  const q = await readParams(searchParams);
  // Code step while a "code sent" cookie for this tenant is live (REQ-003).
  const pending = await readOtpPending("emp", tenant.id);
  const sent = pending && (await challengeInfo(db, { challengeId: pending.c, audience: "emp", tenantId: tenant.id }));
  return (
    // A centred column of at most 28rem at every width (REQ-022 #9); the brand header runs under the status bar,
    // its text below the safe-area inset (REQ-023 #1).
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <section className="brand-surface relative overflow-hidden px-6 pt-[calc(env(safe-area-inset-top)+3.5rem)] pb-20 text-white">
        <div className="brand-grid absolute inset-0" />
        <div className="relative">
          <span className="grid size-14 place-items-center rounded-2xl bg-white shadow-[0_14px_34px_-12px_oklch(0.15_0.1_270/0.9)]">
            <Image src="/roqit-logo.png" alt="" width={34} height={34} />
          </span>
          <h1 className="mt-6 text-[1.9rem] leading-tight font-semibold tracking-[-0.03em]">Hello!</h1>
          <p className="mt-1.5 text-[14px] text-white/75">Your attendance, leave and payslips at {tenant.name}.</p>
        </div>
      </section>
      <section className="relative -mt-10 flex-1 px-4">
        <div className="card rise p-5 shadow-raised">
          <Flash ok={q("ok")} err={q("err")} />
          {sent ? (
            <>
              <p className="mb-4 text-[14px]">
                We sent a code to <span className="font-semibold">{maskMobile(sent.identifier)}</span>
              </p>
              <form action={verifyEmployeeCode} className="space-y-4">
                <Field label="6-digit code">
                  <input
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    autoFocus
                    className="input h-12 text-[18px] tracking-[0.3em]"
                  />
                </Field>
                <button className="btn-primary h-12 w-full rounded-xl text-[15px]">
                  Sign in
                  <ArrowRight aria-hidden className="size-4" />
                </button>
              </form>
              <div className="mt-4 flex items-center justify-between text-[13px]">
                <form action={resendEmployeeCode}>
                  <button className="hit font-medium text-primary hover:underline">Send a new code</button>
                </form>
                <form action={cancelEmployeeCode}>
                  <button className="hit text-muted-foreground hover:underline">Use a different mobile</button>
                </form>
              </div>
            </>
          ) : (
            <form action={requestEmployeeCode} className="space-y-4">
              <Field label="Mobile number">
                <input name="mobile" type="tel" inputMode="numeric" autoComplete="tel" required placeholder="e.g. 98xxxxxxxx" className="input h-12 text-[16px] tracking-wide" />
              </Field>
              <button className="btn-primary h-12 w-full rounded-xl text-[15px]">
                Send code
                <ArrowRight aria-hidden className="size-4" />
              </button>
            </form>
          )}
        </div>
        <p className="mt-5 flex items-center justify-center gap-1.5 text-[13px] text-muted-foreground">
          <Smartphone aria-hidden className="size-3.5" />
          Mobile changed? Ask HR to update it.
        </p>
      </section>
    </main>
  );
}
