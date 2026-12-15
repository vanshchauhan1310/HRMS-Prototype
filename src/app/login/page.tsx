import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Smartphone } from "lucide-react";
import { loginHr } from "@/app/actions/auth";
import { AuthShell } from "@/components/auth";
import { Field, Flash } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { currentTenant, getHr } from "@/lib/session";

const SSO_ERRORS: Record<string, string> = {
  expired: "The link from ROQIT expired. Click HRMS in ROQIT again.",
  used: "That link was already used. Click HRMS in ROQIT again.",
  "no-access": "Your ROQIT account has no HRMS access. Ask your HR Admin to add your email.",
  invalid: "The link from ROQIT isn't valid. Click HRMS in ROQIT again.",
  off: "Sign-in from ROQIT is not on for your company. Sign in with email and password.",
};

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await getHr()) redirect("/");
  const tenant = await currentTenant();
  const q = await readParams(searchParams);
  const sso = q("sso");
  return (
    <AuthShell eyebrow={tenant.name}>
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.03em]">Welcome back</h1>
      <p className="mt-1.5 mb-7 text-[13.5px] text-muted-foreground">
        Sign in to <span className="font-semibold text-foreground">{tenant.name}</span>. From ROQIT, the <span className="font-semibold text-foreground">HRMS</span> button signs you in
        directly.
      </p>
      <Flash err={q("err") ?? (sso ? (SSO_ERRORS[sso] ?? SSO_ERRORS.invalid) : undefined)} />
      <form action={loginHr} className="space-y-4">
        <Field label="Work email">
          <input name="email" type="email" autoComplete="username" required placeholder="you@company.com" className="input h-10" />
        </Field>
        <Field label="Password">
          <input name="password" type="password" autoComplete="current-password" required className="input h-10" />
        </Field>
        <button className="btn-primary h-10 w-full text-[14px]">
          Sign in
          <ArrowRight aria-hidden className="size-4" />
        </button>
      </form>
      <Link href="/m/login" className="mt-8 flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 text-[13px] shadow-card transition hover:border-border-strong">
        <span className="grid size-9 place-items-center rounded-lg bg-primary-soft text-primary">
          <Smartphone aria-hidden className="size-[18px]" />
        </span>
        <span className="flex-1">
          <span className="block font-semibold">Employee?</span>
          <span className="block text-xs text-muted-foreground">Open the phone app with your Employee ID</span>
        </span>
        <ArrowRight aria-hidden className="size-4 text-muted-foreground" />
      </Link>
    </AuthShell>
  );
}
