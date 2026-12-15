// The employee app: phone-sized, a floating bottom bar instead of a sidebar.
// Each thing lives in one place: leave balance, payslips, documents and holidays are tiles on Home, so the
// bar holds only Home, Attendance, Requests, Team (managers) and Me. Items follow the switches and category.
import { PhoneNav, type NavItem } from "@/components/nav";
import { db } from "@/db";
import { directReports } from "@/lib/people";
import { pendingForManager } from "@/lib/requests";
import { getEmployee } from "@/lib/session";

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
    <div className="min-h-screen bg-[linear-gradient(180deg,oklch(0.965_0.012_268),var(--background)_340px)]">
      <div className={`mx-auto min-h-screen max-w-md ${ctx ? "pb-28" : ""}`}>
        {children}
        {ctx ? <PhoneNav items={items} /> : null}
      </div>
    </div>
  );
}
