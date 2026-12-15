import Image from "next/image";
import { redirect } from "next/navigation";
import { ArrowRight, KeyRound } from "lucide-react";
import { loginEmployee } from "@/app/actions/auth";
import { Field, Flash } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { currentTenant, getEmployee } from "@/lib/session";

export default async function PhoneLoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await getEmployee()) redirect("/m");
  const tenant = await currentTenant();
  const q = await readParams(searchParams);
  return (
    <main className="flex min-h-screen flex-col">
      <section className="brand-surface relative overflow-hidden px-6 pt-14 pb-20 text-white">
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
          <Flash err={q("err")} />
          <form action={loginEmployee} className="space-y-4">
            <Field label="Employee ID">
              <input name="code" required autoComplete="username" autoCapitalize="characters" placeholder="e.g. AE1001" className="input h-12 text-[16px] tracking-wide uppercase" />
            </Field>
            <Field label="Password">
              <input name="password" type="password" required autoComplete="current-password" className="input h-12 text-[16px]" />
            </Field>
            <button className="btn-primary h-12 w-full rounded-xl text-[15px]">
              Sign in
              <ArrowRight aria-hidden className="size-4" />
            </button>
          </form>
        </div>
        <p className="mt-5 flex items-center justify-center gap-1.5 text-[13px] text-muted-foreground">
          <KeyRound aria-hidden className="size-3.5" />
          Forgot your password? Your HR sets a new one.
        </p>
      </section>
    </main>
  );
}
