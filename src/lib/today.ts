// Today's self card (REQ-018, REQ-020): every punch of today labelled In/Out, the counts, worked, breaks,
// late/early and OT, for the phone home and the HR Today page. Pure: no database, no clock.
import type { punchSource } from "@/db/schema";
import { DUPLICATE_WINDOW_MINUTES } from "./rules";
import { hhmm } from "./time";

export type PunchSource = (typeof punchSource.enumValues)[number];

export interface TodayPunch {
  at: Date;
  source: PunchSource;
}

export interface TimelineItem {
  at: Date;
  label: "In" | "Out";
  source: PunchSource;
}

export interface TodaySummary {
  /** Deduplicated punches in time order, labelled In, Out, In … by order (REQ-016) */
  timeline: TimelineItem[];
  ins: number;
  outs: number;
  /** Minutes inside closed In→Out pairs, rounded once (as `pairPunches`) */
  closedMin: number;
  /** The open check-in (odd count), else null (as `pairPunches`) */
  openIn: Date | null;
  /** Minutes between each Out and the next In */
  breakMin: number;
  shiftMin: number;
  /** From the cell (REQ-012): null = not measured */
  lateMin: number | null;
  earlyMin: number | null;
  /** The cell's OT, or null when the employee doesn't earn OT */
  otMin: number | null;
}

/** The parts of today's sheet cell the card reads. */
export interface TodayCell {
  lateMin: number | null;
  earlyMin: number | null;
  otMin: number;
}

/**
 * One pass over today's punches (sorted first, like `dedupePunches`): drops double reads within
 * DUPLICATE_WINDOW_MINUTES of the last kept punch, labels the rest In/Out by order and sums pairs and breaks.
 * Same results as `pairPunches(dedupePunches(...))` and `breakMinutes`, without a second loop.
 */
export function todaySummary(punches: TodayPunch[], cell: TodayCell | null | undefined, shift: { minutes: number; earnsOt: boolean }): TodaySummary {
  const sorted = punches.length > 1 ? [...punches].sort((a, b) => a.at.getTime() - b.at.getTime()) : punches;
  const timeline: TimelineItem[] = [];
  let last: Date | null = null;
  let lastIn: Date | null = null;
  let closedMs = 0;
  let breakMs = 0;
  for (const p of sorted) {
    if (last && p.at.getTime() - last.getTime() < DUPLICATE_WINDOW_MINUTES * 60_000) continue;
    const isIn = timeline.length % 2 === 0;
    if (isIn) {
      // An In after an Out: the gap is a break.
      if (last) breakMs += p.at.getTime() - last.getTime();
      lastIn = p.at;
    } else if (lastIn) {
      closedMs += p.at.getTime() - lastIn.getTime();
    }
    timeline.push({ at: p.at, label: isIn ? "In" : "Out", source: p.source });
    last = p.at;
  }
  const ins = Math.ceil(timeline.length / 2);
  return {
    timeline,
    ins,
    outs: timeline.length - ins,
    closedMin: Math.round(closedMs / 60_000),
    openIn: timeline.length % 2 === 1 ? timeline[timeline.length - 1].at : null,
    breakMin: Math.round(breakMs / 60_000),
    shiftMin: shift.minutes,
    lateMin: cell?.lateMin ?? null,
    earlyMin: cell?.earlyMin ?? null,
    otMin: shift.earnsOt ? (cell?.otMin ?? 0) : null,
  };
}

/** What the card shows instead of a timer on a day off work without punches (as the phone did before). */
export function dayNoteOf(
  cell: { blank: boolean; status: string; leaveCode?: string | null; offReason?: string | null } | null | undefined,
): string | null {
  if (!cell || cell.blank) return null;
  switch (cell.status) {
    case "leave":
      return `On leave today${cell.leaveCode ? ` (${cell.leaveCode})` : ""}`;
    case "comp_off":
      return "Comp-off today";
    case "on_duty":
      return "On duty today";
    case "off":
      return cell.offReason === "holiday" ? "Holiday today" : "Weekly off today";
    default:
      return null;
  }
}

/** "1 check-in · 0 check-outs" */
export function countsLine(s: Pick<TodaySummary, "ins" | "outs">): string {
  return `${s.ins} check-in${s.ins === 1 ? "" : "s"} · ${s.outs} check-out${s.outs === 1 ? "" : "s"}`;
}

/** The card's timeline as plain values for the client: times already in IST. */
export interface TimelineChip {
  key: string;
  label: "In" | "Out";
  time: string;
  source: PunchSource;
}

export function timelineChips(timeline: TimelineItem[]): TimelineChip[] {
  return timeline.map((t, i) => ({ key: `${i}-${t.at.getTime()}`, label: t.label, time: hhmm(t.at), source: t.source }));
}

/**
 * The day the home card's "Missed a punch? Fix it" link opens (REQ-019 #9), or null: today when it has no punch
 * (an absent working day) and the shift has started, else the newest day of the loaded month in the last 7 days
 * with a missing punch.
 */
export function punchFixLinkDay(
  cells: Iterable<{ date: string; blank: boolean; status: string; missingPunch: boolean }>,
  p: { today: string; todayPunches: number; nowMin: number; shiftStartMin: number; weekAgo: string },
): string | null {
  let newest: string | null = null;
  for (const c of cells) {
    if (c.blank || c.date > p.today || c.date < p.weekAgo) continue;
    if (c.date === p.today) {
      if (p.todayPunches === 0 && c.status === "absent" && p.nowMin >= p.shiftStartMin) return p.today;
      continue;
    }
    if (c.missingPunch && (!newest || c.date > newest)) newest = c.date;
  }
  return newest;
}
