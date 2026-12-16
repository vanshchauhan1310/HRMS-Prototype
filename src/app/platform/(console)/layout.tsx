import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { LogOut, ShieldCheck } from "lucide-react";
import { logoutPlatform } from "@/app/actions/platform";
import { BackButton, NavTracker } from "@/components/client";
import { Avatar } from "@/components/ui";
import { requirePlatformAdmin } from "@/lib/session";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const admin = await requirePlatformAdmin();
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 bg-sidebar text-sidebar-foreground shadow-[0_1px_0_oklch(1_0_0/0.06)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <Link href="/platform" className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-white/95 shadow-card">
              <Image src="/roqit-logo.png" alt="" width={22} height={22} />
            </span>
            <span className="leading-tight">
              <span className="block text-[13.5px] font-semibold text-white">ROQIT HRMS</span>
              <span className="block text-[11px] text-sidebar-muted">Platform console</span>
            </span>
            <span className="ml-2 hidden items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white/85 ring-1 ring-white/15 sm:inline-flex">
              <ShieldCheck aria-hidden className="size-3" />
              ROQIT staff only
            </span>
          </Link>
          <div className="flex items-center gap-3 text-xs">
            <Avatar name={admin.name} size={28} />
            <span className="hidden text-sidebar-foreground/85 sm:inline">{admin.name}</span>
            <form action={logoutPlatform}>
              <button className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 font-semibold text-sidebar-muted transition hover:bg-white/[0.07] hover:text-white">
                <LogOut aria-hidden className="size-3.5" />
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-7">
        <Suspense fallback={null}>
          <NavTracker />
        </Suspense>
        <BackButton className="mb-4" />
        {children}
      </main>
    </div>
  );
}
