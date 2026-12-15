"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  FileText,
  Gauge,
  Home,
  IndianRupee,
  Inbox,
  LayoutGrid,
  Network,
  Palmtree,
  Settings2,
  Timer,
  UserRound,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

/** Icons by name: a server layout can pass a name to this client component, not a component. */
const ICONS = {
  today: Gauge,
  employees: Users,
  attendance: CalendarClock,
  register: LayoutGrid,
  overtime: Timer,
  leave: Palmtree,
  payslips: IndianRupee,
  settings: Settings2,
  home: Home,
  calendar: CalendarDays,
  month: CalendarRange,
  me: UserRound,
  docs: FileText,
  company: Building2,
  requests: Inbox,
  team: UsersRound,
  org: Network,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  badge?: number;
  /** A heading shown above the first item of each group (sidebar only) */
  group?: string;
}

function isActive(path: string, href: string) {
  if (href === "/" || href === "/m") return path === href;
  return path === href || path.startsWith(`${href}/`);
}

/** The dark sidebar on a laptop. */
export function SideNav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  let lastGroup: string | undefined;
  return (
    <nav className="flex flex-col gap-0.5">
      {items.map((i) => {
        const active = isActive(path, i.href);
        const Icon = ICONS[i.icon];
        const heading = i.group && i.group !== lastGroup ? i.group : null;
        lastGroup = i.group ?? lastGroup;
        return (
          <div key={i.href}>
            {heading ? <div className="px-3 pt-5 pb-1.5 text-[10.5px] font-semibold tracking-[0.12em] text-sidebar-muted/80 uppercase">{heading}</div> : null}
            <Link
              href={i.href}
              aria-current={active ? "page" : undefined}
              className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] font-medium transition-colors ${
                active ? "bg-white/[0.09] text-white" : "text-sidebar-foreground/75 hover:bg-white/[0.05] hover:text-white"
              }`}
            >
              {active ? <span className="absolute top-1.5 bottom-1.5 -left-3 w-[3px] rounded-r-full bg-[oklch(0.72_0.16_275)]" /> : null}
              <Icon aria-hidden className={`size-[17px] shrink-0 ${active ? "text-[oklch(0.8_0.12_275)]" : "text-sidebar-muted group-hover:text-sidebar-foreground"}`} strokeWidth={2} />
              <span className="flex-1">{i.label}</span>
              {i.badge ? <span className="num rounded-full bg-[oklch(0.64_0.2_25)] px-1.5 py-px text-[11px] font-semibold text-white">{i.badge}</span> : null}
            </Link>
          </div>
        );
      })}
    </nav>
  );
}

/** The same menu on a phone-sized screen: one scrolling row of pills under the header. */
export function TopNav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1.5 overflow-x-auto border-b border-border bg-card/90 px-3 py-2 backdrop-blur md:hidden">
      {items.map((i) => {
        const active = isActive(path, i.href);
        const Icon = ICONS[i.icon];
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition ${
              active ? "bg-foreground text-white" : "bg-muted text-foreground/80"
            }`}
          >
            <Icon aria-hidden className="size-3.5" />
            {i.label}
            {i.badge ? ` (${i.badge})` : ""}
          </Link>
        );
      })}
    </nav>
  );
}

/** The employee app's bottom bar: floating, frosted, with the current tab lit. */
export function PhoneNav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 mx-auto max-w-md px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
      <div className="flex rounded-2xl border border-white/60 bg-card/85 p-1.5 shadow-raised backdrop-blur-xl">
        {items.map((i) => {
          const active = isActive(path, i.href);
          const Icon = ICONS[i.icon];
          return (
            <Link
              key={i.href}
              href={i.href}
              aria-current={active ? "page" : undefined}
              className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10.5px] font-semibold transition ${
                active ? "bg-primary-soft text-primary" : "text-muted-foreground"
              }`}
            >
              <span className="relative">
                <Icon aria-hidden className="size-5" strokeWidth={active ? 2.3 : 1.9} />
                {i.badge ? (
                  <span className="num absolute -top-1.5 -right-2.5 grid h-4 min-w-4 place-items-center rounded-full bg-[oklch(0.62_0.21_25)] px-1 text-[10px] leading-none font-bold text-white ring-2 ring-card">
                    {i.badge}
                  </span>
                ) : null}
              </span>
              {i.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** Tabs inside a section (Settings, Leave): the current one is raised. `exact` hrefs only match themselves. */
export function TabNav({ items, exact = [] }: { items: { href: string; label: string }[]; exact?: string[] }) {
  const path = usePathname();
  return (
    <nav className="rise mb-6 -mx-1 overflow-x-auto px-1 pb-1">
      <div className="inline-flex gap-1 rounded-xl border border-border bg-muted/60 p-1">
        {items.map((i) => {
          const active = exact.includes(i.href) ? path === i.href : path === i.href || path.startsWith(`${i.href}/`);
          return (
            <Link
              key={i.href}
              href={i.href}
              aria-current={active ? "page" : undefined}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition ${
                active ? "bg-card text-foreground shadow-card ring-1 ring-border" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {i.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
