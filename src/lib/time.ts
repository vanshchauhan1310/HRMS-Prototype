// Dates are India time (IST, UTC+05:30, no daylight saving). A "date" is a YYYY-MM-DD string.
const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export function istDate(d: Date): string {
  return new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
}

/** Minutes after IST midnight */
export function istMinutes(d: Date): number {
  const x = new Date(d.getTime() + IST_MS);
  return x.getUTCHours() * 60 + x.getUTCMinutes();
}

/** The instant of IST midnight at the start of `date` */
export function istStart(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) - IST_MS);
}

/** `date` at `minutes` after IST midnight */
export function istAt(date: string, minutes: number): Date {
  return new Date(istStart(date).getTime() + minutes * 60_000);
}

export function todayIst(now: Date = new Date()): string {
  return istDate(now);
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Monday … Sunday of the week that holds `date` (the regularisation limit counts per week). */
export function weekOf(date: string): { from: string; to: string } {
  const back = (weekday(date) + 6) % 7;
  const from = addDays(date, -back);
  return { from, to: addDays(from, 6) };
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function monthDays(month: string): string[] {
  const out: string[] = [];
  for (let d = `${month}-01`; monthOf(d) === month; d = addDays(d, 1)) out.push(d);
  return out;
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return t.toISOString().slice(0, 7);
}

export function isDate(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

export function isMonth(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

/** "HH:MM" → minutes, or null */
export function parseHhmm(s: string): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function minutesToHhmm(min: number): string {
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}

export function hhmm(d: Date | null | undefined): string {
  return d ? minutesToHhmm(istMinutes(d)) : "—";
}

/** 510 → "8h 30m" */
export function duration(min: number): string {
  if (min <= 0) return "0h";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** 510 → "8:30", 65 → "1:05"; 0 or less → "" (hours:minutes, for Excel) */
export function hMm(min: number): string {
  if (min <= 0) return "";
  return `${Math.floor(min / 60)}:${pad(min % 60)}`;
}

/** 90 → "1.5" (hours, for reports) */
export function hoursDecimal(min: number): number {
  return Math.round((min / 60) * 100) / 100;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export function dateLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${DAYS[weekday(date)]} ${d} ${MONTHS[m - 1]} ${y}`;
}

export function dayName(date: string): string {
  return DAYS[weekday(date)];
}

/** "just now", "5 min ago", "3 h ago", "2 days ago" */
export function ago(d: Date, now: Date = new Date()): string {
  const min = Math.max(0, Math.round((now.getTime() - d.getTime()) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.floor(h / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
