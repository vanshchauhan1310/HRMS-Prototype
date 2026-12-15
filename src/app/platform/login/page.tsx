import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ArrowRight, Lock } from "lucide-react";
import { loginPlatform } from "@/app/actions/platform";
import { AuthShell } from "@/components/auth";
import { Field, Flash } from "@/components/ui";
import { readParams, type SearchParams } from "@/lib/params";
import { getPlatformAdmin } from "@/lib/session";
import { isPlatformHost, requestHost } from "@/lib/tenant-host";

export default async function PlatformLogin({ searchParams }: { searchParams: SearchParams }) {
  if (!isPlatformHost(requestHost(await headers()))) notFound();
  if (await getPlatformAdmin()) redirect("/platform");
  const q = await readParams(searchParams);
  return (
    <AuthShell eyebrow="Platform console" dark>
      <span className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-foreground px-2.5 py-1 text-[11px] font-semibold tracking-wide text-white uppercase">
        <Lock aria-hidden className="size-3" />
        ROQIT staff only
      </span>
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.03em]">Platform console</h1>
      <p className="mt-1.5 mb-7 text-[13.5px] text-muted-foreground">Create companies, turn their features on or off, and support their HR Admins.</p>
      <Flash err={q("err")} />
      <form action={loginPlatform} className="space-y-4">
        <Field label="Email">
          <input name="email" type="email" autoComplete="username" required className="input h-10" />
        </Field>
        <Field label="Password">
          <input name="password" type="password" autoComplete="current-password" required className="input h-10" />
        </Field>
        <button className="btn-primary h-10 w-full bg-foreground text-[14px] hover:bg-foreground/90">
          Sign in
          <ArrowRight aria-hidden className="size-4" />
        </button>
      </form>
    </AuthShell>
  );
}
