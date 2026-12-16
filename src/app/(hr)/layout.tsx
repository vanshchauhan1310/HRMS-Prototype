import { Suspense } from "react";
import { and, eq, inArray } from "drizzle-orm";
import Image from "next/image";
import { LogOut, Search } from "lucide-react";
import { logoutHr } from "@/app/actions/auth";
import { db } from "@/db";
import { employees, entries } from "@/db/schema";
import { BackButton, NavTracker } from "@/components/client";
import { SideNav, TopNav, type NavItem } from "@/components/nav";
import { Avatar } from "@/components/ui";
import { ROLE_LABEL } from "@/lib/scope";
import { requireHr } from "@/lib/session";
import { dateLabel } from "@/lib/time";

export default async function HrLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireHr();
  const unitName = ctx.user.role === "unit_hr" ? ctx.units[0]?.name : null;
  const f = ctx.features;
  let pending = 0;
  // Requests are on in every tenant (REQ-009): leave is open to every employee.
  if (ctx.allowed.length) {
    const rows = await db
      .select({ id: entries.id })
      .from(entries)
      .innerJoin(employees, eq(employees.id, entries.employeeId))
      .where(and(eq(entries.tenantId, ctx.tenantId), eq(entries.status, "pending"), inArray(employees.unitId, ctx.allowed)));
    pending = rows.length;
  }
  const items: NavItem[] = [
    { href: "/", label: "Today", icon: "today", group: "Overview" },
    { href: "/requests", label: "Requests", icon: "requests", badge: pending, group: "Overview" },
    { href: "/employees", label: "Employees", icon: "employees", group: "Workforce" },
    ...(f.managers ? [{ href: "/people", label: "Org chart", icon: "org", group: "Workforce" } as NavItem] : []),
    { href: "/attendance", label: "Attendance", icon: "attendance", group: "Workforce" },
    { href: "/register", label: "Month register", icon: "register", group: "Workforce" },
    ...(f.overtime ? [{ href: "/overtime", label: "Overtime", icon: "overtime", group: "Workforce" } as NavItem] : []),
    ...(f.leave ? [{ href: "/leave", label: "Leave", icon: "leave", group: "Time off & pay" } as NavItem] : []),
    ...(f.payslips ? [{ href: "/payslips", label: "Payslips", icon: "payslips", group: "Time off & pay" } as NavItem] : []),
    ...(ctx.isAdmin ? [{ href: "/settings", label: "Settings", icon: "settings", group: "Admin" } as NavItem] : []),
  ];
  const role = `${ROLE_LABEL[ctx.user.role]}${unitName ? ` · ${unitName}` : ""}`;
  return (
    <div className="flex min-h-screen">
      <div className="hidden w-[248px] shrink-0 bg-sidebar md:block">
      <aside className="sticky top-0 flex h-screen flex-col overflow-hidden text-sidebar-foreground">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-[radial-gradient(120%_80%_at_0%_0%,oklch(0.5_0.2_275/0.35),transparent_70%)]" />
        <div className="relative flex items-center gap-2.5 px-5 pt-5 pb-4">
          <span className="grid size-9 place-items-center rounded-xl bg-white/95 shadow-[0_6px_20px_-6px_oklch(0.6_0.2_275/0.8)]">
            <Image src="/roqit-logo.png" alt="" width={24} height={24} />
          </span>
          <div className="min-w-0 leading-tight">
            <div className="text-[14px] font-semibold tracking-[-0.01em] text-white">ROQIT HRMS</div>
            <div className="truncate text-xs text-sidebar-muted">{ctx.tenant.name}</div>
          </div>
        </div>
        <div className="relative flex-1 overflow-y-auto px-3 pb-4">
          <SideNav items={items} />
        </div>
        <div className="relative border-t border-white/[0.07] p-3">
          <div className="flex items-center gap-2.5 rounded-xl px-2 py-2">
            <Avatar name={ctx.user.name} size={34} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-semibold text-white">{ctx.user.name}</div>
              <div className="truncate text-xs text-sidebar-muted">{role}</div>
            </div>
            <form action={logoutHr}>
              <button className="grid size-8 place-items-center rounded-lg text-sidebar-muted transition hover:bg-white/[0.07] hover:text-white" title="Sign out" aria-label="Sign out">
                <LogOut aria-hidden className="size-4" />
              </button>
            </form>
          </div>
        </div>
      </aside>
      </div>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-10 hidden h-14 items-center justify-between gap-4 border-b border-border/80 bg-background/80 px-6 backdrop-blur-xl md:flex">
          <form action="/employees" method="get" className="relative w-full max-w-sm">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input name="q" placeholder="Find an employee by name, ID or mobile" className="input h-9 rounded-full bg-card pl-9" aria-label="Find an employee" />
          </form>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="hidden rounded-full border border-border bg-card px-2.5 py-1 font-medium lg:inline">{dateLabel(ctx.today)}</span>
            <span className="rounded-full border border-border bg-card px-2.5 py-1 font-medium">{ctx.tenant.name}</span>
          </div>
        </header>
        <header className="flex items-center justify-between border-b border-border bg-sidebar px-4 py-2.5 md:hidden">
          <span className="flex items-center gap-2 text-sm font-semibold text-white">
            <Image src="/roqit-logo.png" alt="" width={20} height={20} className="rounded bg-white p-0.5" />
            ROQIT HRMS <span className="font-normal text-sidebar-muted">· {ctx.tenant.name}</span>
          </span>
          <form action={logoutHr}>
            <button className="text-xs font-semibold text-sidebar-muted hover:text-white">Sign out</button>
          </form>
        </header>
        <TopNav items={items} />
        <main className="mx-auto max-w-[1440px] px-4 py-6 md:px-8 md:py-7">
          <Suspense fallback={null}>
            <NavTracker />
          </Suspense>
          <BackButton className="mb-4" />
          {children}
        </main>
      </div>
    </div>
  );
}
