// Who was in at a given moment, from a day's in→out pairs (REQ-013, REQ-016). Pure: no database.
import type { DayCell } from "./attendance";
import { istAt, istDate } from "./time";

export type Presence = "in" | "out" | "unknown";

type PresenceCell = Pick<DayCell, "date" | "blank" | "status" | "pairs" | "openIn">;

/**
 * "in" inside a closed pair (In ≤ at < Out), or after today's open In; "unknown" in the future or after a past
 * day's unpaired In (a missing punch); "out" otherwise (before the first In, in a break, after the last Out, or not present).
 */
export function presenceAt(cell: PresenceCell, at: Date, now: Date): Presence {
  const t = at.getTime();
  if (t > now.getTime()) return "unknown";
  if (cell.blank || cell.status !== "present") return "out";
  for (const p of cell.pairs) {
    if (p.outAt && p.inAt.getTime() <= t && t < p.outAt.getTime()) return "in";
  }
  if (cell.openIn && cell.openIn.getTime() <= t) return cell.date === istDate(now) ? "in" : "unknown";
  return "out";
}

/** Headcount "in" at the start of each hour of `date` (IST); null for an hour still to come. */
export function hourlyCounts(cells: PresenceCell[], date: string, now: Date): (number | null)[] {
  const out: (number | null)[] = [];
  for (let h = 0; h < 24; h++) {
    const at = istAt(date, h * 60);
    if (at.getTime() > now.getTime()) {
      out.push(null);
      continue;
    }
    let n = 0;
    for (const c of cells) if (presenceAt(c, at, now) === "in") n++;
    out.push(n);
  }
  return out;
}
