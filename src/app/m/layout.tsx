// The employee app, in three sizes (REQ-022), all from CSS breakpoints:
// phone (< 640px): one max-w-md column (as before) with a floating bottom bar; tablet (640–1023px): a 720px column, the bar kept;
// laptop (1024px+): a side nav on the left instead of the bar, content in a column of up to 1024px.
// Each thing lives in one place: leave balance, payslips, documents and holidays are tiles on Home, so the
// nav holds only Home, Attendance, Requests, Team (managers) and Me. Items follow the switches and category.
import type { Viewport } from "next";
import { Suspense } from "react";
import { BackButton, NavTracker } from "@/components/client";
import { PhoneNav, PhoneSideNav, type NavItem } from "@/components/nav";
import { db } from "@/db";
import { directReports } from "@/lib/people";
import { pendingForManager } from "@/lib/requests";
import { getEmployee } from "@/lib/session";

// Content may run to the screen edges on notched phones; the layout pads with the safe-area insets (REQ-023 #1).
export const viewport: Viewport = { viewportFit: "cover" };

export default async function PhoneLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getEmployee();
  let teamItem: NavItem | null = null;
  if (ctx?.can.managers) {
    const team = await directReports(db, ctx.tenant.id, ctx.employee.id);
    if (team.length) teamItem = { href: "/m/team", label: "Team", icon: "team", badge: (await pendingForManager(db, ctx.employee)).length };
  }
  const items: NavItem[] = ctx
    ? [
        { href: "/m", label: "Home", icon: "home" },
        { href: "/m/attendance", label: "Attendance", icon: "calendar" },
        ...(ctx.can.anyRequest ? [{ href: "/m/requests", label: "Requests", icon: "requests" } as NavItem] : []),
        ...(teamItem ? [teamItem] : []),
        { href: "/m/me", label: "Me", icon: "me" },
      ]
    : [];
  return (
    <div className="phone-app min-h-dvh bg-[linear-gradient(180deg,oklch(0.965_0.012_268),var(--background)_340px)]">
      {ctx ? <PhoneSideNav items={items} /> : null}
      <div className={ctx ? "lg:pl-[calc(15rem+env(safe-area-inset-left))]" : ""}>
        <div
          className={`mx-auto min-h-dvh max-w-md pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] sm:max-w-[720px] ${
            ctx ? "pt-[max(env(safe-area-inset-top),0px)] pb-28 lg:max-w-[1024px] lg:pb-0 lg:pl-0" : ""
          }`}
        >
          <Suspense fallback={null}>
            <NavTracker />
          </Suspense>
          <BackButton className="back-hit rise -mb-2 px-4 pt-5" />
          {children}
          {ctx ? <PhoneNav items={items} /> : null}
        </div>
      </div>
    </div>
  );
}
