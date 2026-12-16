// REQ-017: the Back control's rules, pure so they can be tested. The client parts (BackButton, NavTracker)
// live in src/components/client.tsx and keep the tab's visited URLs in sessionStorage.

export type Area = "hr" | "phone" | "platform";

/** Which app a path belongs to: the phone app (/m…), the platform console (/platform…) or the HR web app. */
export function areaOf(pathname: string): Area {
  if (pathname === "/m" || pathname.startsWith("/m/")) return "phone";
  if (pathname === "/platform" || pathname.startsWith("/platform/")) return "platform";
  return "hr";
}

/** Pages with no Back: the three area homes and the three sign-in pages. */
const NO_PARENT = new Set(["/", "/m", "/platform", "/login", "/m/login", "/platform/login"]);

/** Where Back goes when there is no usable history: the page's parent, or null on a home or sign-in page. */
export function parentOf(pathname: string, search: string): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (NO_PARENT.has(path)) return null;
  if (path === "/m/attendance/day") {
    const d = new URLSearchParams(search).get("d");
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `/m/attendance?month=${d.slice(0, 7)}` : "/m/attendance";
  }
  if (path.startsWith("/platform/tenants/")) return "/platform";
  const parent = path.slice(0, path.lastIndexOf("/"));
  return parent || "/";
}

function screenKey(url: string): string {
  const u = new URL(url, "http://x");
  u.searchParams.delete("ok");
  u.searchParams.delete("err");
  u.searchParams.sort();
  return `${u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : u.pathname}?${u.searchParams.toString()}`;
}

/** True when two in-app URLs are the same screen: same path and same query once `ok` and `err` are removed. */
export function sameScreen(a: string, b: string): boolean {
  return screenKey(a) === screenKey(b);
}

/**
 * How many history steps back reach the newest entry of `stack` (oldest first, current last) that is a different
 * screen from `current` and in the same area; 0 when there is none. Scans from the end and stops at the first match.
 */
export function backSteps(stack: readonly string[], current: string): number {
  const area = areaOf(new URL(current, "http://x").pathname);
  for (let i = stack.length - 2; i >= 0; i--) {
    if (sameScreen(stack[i], current)) continue;
    if (areaOf(new URL(stack[i], "http://x").pathname) === area) return stack.length - 1 - i;
  }
  return 0;
}

/** sessionStorage key and cap for the tab's visited URLs. */
export const NAV_KEY = "hrms_nav";
export const NAV_CAP = 50;
