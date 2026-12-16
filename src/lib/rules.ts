// The attendance rules (plan section 4). Pure: no database, no clock.
import type { DayStatus, EntryType } from "@/db/schema";
import { dateLabel, hhmm, istDate, istMinutes } from "./time";

export type { DayStatus };

/** Default OT rule: from 30 minutes past the shift, in 30-minute steps. Each tenant can change it (Settings → Rules). */
export const OT_MIN_MINUTES = 30;
export const OT_STEP_MINUTES = 30;
/** A day is short (and can be regularised) when it ends at least this many minutes before the full shift. */
export const REGULARISE_SHORT_MINUTES = 30;
/** A second punch this close to the one before is a double read and is ignored. */
export const DUPLICATE_WINDOW_MINUTES = 2;

export interface OtRule {
  minMinutes: number;
  stepMinutes: number;
}

export const DEFAULT_OT_RULE: OtRule = { minMinutes: OT_MIN_MINUTES, stepMinutes: OT_STEP_MINUTES };

/** Entry types that decide a day's status. A regularisation only marks a present day; a comp-off claim changes no day. */
export type DayEntryType = "leave" | "comp_off" | "on_duty";
export const DAY_ENTRY_TYPES: DayEntryType[] = ["leave", "comp_off", "on_duty"];

export function isDayEntryType(t: EntryType): t is DayEntryType {
  return (DAY_ENTRY_TYPES as string[]).includes(t);
}

export interface DayInput {
  /** Non-voided punches of that day, any order */
  punches: Date[];
  /** An approved Leave, Comp-Off or On-Duty entry; leaveCode is PL, CL … when leave types are on */
  entry: { type: DayEntryType; leaveCode?: string | null } | null;
  /** An approved regularisation of this day */
  regularised?: boolean;
  /** Weekly off or holiday */
  off: "weekly" | "holiday" | null;
  shiftMinutes: number;
  /** The OT rule when this employee earns OT (category + overtime switch), else null */
  ot: OtRule | null;
  /** Today is still running: an odd punch count means "in, not out yet", not a missing punch */
  isToday: boolean;
}

export interface DayResult {
  status: DayStatus;
  inAt: Date | null;
  outAt: Date | null;
  workedMin: number;
  otMin: number;
  missingPunch: boolean;
  offReason: "weekly" | "holiday" | null;
  /** Punched on a weekly off or holiday */
  offDayWork: boolean;
  /** PL, CL … on a leave day */
  leaveCode: string | null;
  /** Regularised: present, and worked = the shift, whatever the punches say */
  regularised: boolean;
  /** The day's in→out pairs, from the deduplicated punches by order (In, Out, In, Out …) */
  pairs: PunchPair[];
  /** The last punch when the count is odd: still in today, a missing punch on a past day */
  openIn: Date | null;
}

export interface PunchPair {
  inAt: Date;
  outAt: Date | null;
}

export interface Paired {
  pairs: PunchPair[];
  /** Minutes inside the closed pairs, rounded once */
  closedMin: number;
  openIn: Date | null;
}

/**
 * Pairs sorted, deduplicated punches by order: In, Out, In, Out …. One pass, O(p).
 * Only closed pairs count towards `closedMin`; a trailing odd punch is `openIn`.
 */
export function pairPunches(ps: Date[]): Paired {
  const pairs: PunchPair[] = [];
  let closedMs = 0;
  for (let i = 0; i < ps.length; i += 2) {
    const inAt = ps[i];
    const outAt = ps[i + 1] ?? null;
    if (outAt) closedMs += outAt.getTime() - inAt.getTime();
    pairs.push({ inAt, outAt });
  }
  const openIn = ps.length % 2 === 1 ? ps[ps.length - 1] : null;
  return { pairs, closedMin: Math.round(closedMs / 60_000), openIn };
}

/** Minutes between each Out and the next In (breaks). */
export function breakMinutes(pairs: PunchPair[]): number {
  let ms = 0;
  for (let k = 1; k < pairs.length; k++) {
    const prevOut = pairs[k - 1].outAt;
    if (prevOut) ms += pairs[k].inAt.getTime() - prevOut.getTime();
  }
  return Math.round(ms / 60_000);
}

/**
 * In/Out labels for a day's sorted punches (all of them, double reads included):
 * the punches `dedupePunches` keeps are In, Out, In … by order; a dropped double read is null. One pass.
 */
export function labelPunches(sorted: Date[]): ("In" | "Out" | null)[] {
  const out: ("In" | "Out" | null)[] = [];
  let last: Date | null = null;
  let kept = 0;
  for (const p of sorted) {
    if (last && p.getTime() - last.getTime() < DUPLICATE_WINDOW_MINUTES * 60_000) {
      out.push(null);
      continue;
    }
    out.push(kept % 2 === 0 ? "In" : "Out");
    kept++;
    last = p;
  }
  return out;
}

export function dedupePunches(punches: Date[]): Date[] {
  const sorted = [...punches].sort((a, b) => a.getTime() - b.getTime());
  const kept: Date[] = [];
  for (const p of sorted) {
    const last = kept[kept.length - 1];
    if (last && p.getTime() - last.getTime() < DUPLICATE_WINDOW_MINUTES * 60_000) continue;
    kept.push(p);
  }
  return kept;
}

/**
 * REQ-034: when the next punch would count, given today's punches so far. A punch within DUPLICATE_WINDOW_MINUTES of
 * the last counted one is a double read and is ignored everywhere, so the phone refuses it instead of saving it.
 * Returns null when a punch now counts; otherwise the time it will (rounded up to the minute, as shown to people).
 */
export function nextPunchAt(punches: Date[], now: Date): Date | null {
  const last = dedupePunches(punches).at(-1);
  if (!last) return null;
  const at = last.getTime() + DUPLICATE_WINDOW_MINUTES * 60_000;
  if (now.getTime() >= at) return null;
  return new Date(Math.ceil(at / 60_000) * 60_000);
}

export function otFromExtra(extraMinutes: number, rule: OtRule = DEFAULT_OT_RULE): number {
  if (extraMinutes <= 0 || extraMinutes < rule.minMinutes) return 0;
  const step = Math.max(1, rule.stepMinutes);
  return Math.floor(extraMinutes / step) * step;
}

export function computeDay(input: DayInput): DayResult {
  const ps = dedupePunches(input.punches);
  const { pairs, closedMin, openIn } = pairPunches(ps);
  const inAt = ps[0] ?? null;
  // The last closed pair's Out: the last punch when the count is even, the second-to-last when odd.
  const lastClosed = ps.length % 2 === 0 ? pairs[pairs.length - 1] : pairs[pairs.length - 2];
  const outAt = lastClosed?.outAt ?? null;
  const workedMin = closedMin;
  const missing = openIn !== null && !input.isToday;

  // 1. An entry (leave, comp-off, on-duty) decides the day.
  if (input.entry) {
    return {
      status: input.entry.type,
      inAt,
      outAt,
      workedMin,
      otMin: 0,
      missingPunch: false,
      offReason: input.off,
      offDayWork: false,
      leaveCode: input.entry.type === "leave" ? (input.entry.leaveCode ?? null) : null,
      regularised: false,
      pairs,
      openIn,
    };
  }
  // 2. Regularised (approved by the manager or HR): present with the shift's hours, no OT.
  if (input.regularised) {
    return {
      status: "present",
      inAt,
      outAt,
      workedMin: input.shiftMinutes,
      otMin: 0,
      missingPunch: false,
      offReason: input.off,
      offDayWork: false,
      leaveCode: null,
      regularised: true,
      pairs,
      openIn,
    };
  }
  // 3. No punch: off day or absent.
  if (ps.length === 0) {
    return {
      status: input.off ? "off" : "absent",
      inAt: null,
      outAt: null,
      workedMin: 0,
      otMin: 0,
      missingPunch: false,
      offReason: input.off,
      offDayWork: false,
      leaveCode: null,
      regularised: false,
      pairs: [],
      openIn: null,
    };
  }
  // 4. Any punch: present, also on an off day.
  const otMin = input.ot && outAt && !missing ? otFromExtra(workedMin - input.shiftMinutes, input.ot) : 0;
  return {
    status: "present",
    inAt,
    outAt,
    workedMin,
    otMin,
    missingPunch: missing,
    offReason: input.off,
    offDayWork: input.off !== null,
    leaveCode: null,
    regularised: false,
    pairs,
    openIn,
  };
}

/**
 * Why a day can't be regularised, or null when it can: a working day with an in-punch where the
 * punch-out is missing, or the hours are at least REGULARISE_SHORT_MINUTES short of the shift.
 */
export function regulariseProblem(
  c: Pick<DayResult, "status" | "inAt" | "outAt" | "workedMin" | "offDayWork" | "regularised" | "missingPunch"> & { blank?: boolean },
  shiftMinutes: number,
): string | null {
  if (c.blank) return "There is no attendance for this day yet.";
  if (c.regularised) return "This day is already regularised.";
  if (c.status === "leave" || c.status === "comp_off" || c.status === "on_duty") return `This day is already ${STATUS_LABEL[c.status]}.`;
  if (c.status === "off" || c.offDayWork) return "There is no shift on a weekly off or holiday: nothing to regularise.";
  if (c.status === "absent" || !c.inAt) return "There is no punch on this day. Ask for leave or on-duty instead.";
  if (c.outAt && !c.missingPunch && c.workedMin > shiftMinutes - REGULARISE_SHORT_MINUTES) {
    return `The hours on this day are within ${REGULARISE_SHORT_MINUTES} minutes of the full shift: nothing to regularise.`;
  }
  return null;
}

/**
 * Why a missed punch can't be added at `at` on `date`, or null when it can (REQ-019 #5). Absent and off days are
 * allowed: a forgotten check-in on a day with no punch is the case regularisation can't cover.
 */
export function punchFixProblem(p: {
  cell: (Pick<DayResult, "status" | "regularised"> & { blank?: boolean }) | null | undefined;
  dayPunches: readonly Date[];
  at: Date;
  now: Date;
  date: string;
}): string | null {
  if (p.at.getTime() > p.now.getTime()) return "A punch can't be in the future.";
  if (istDate(p.at) !== p.date) return `The time must be on ${dateLabel(p.date)}.`;
  const c = p.cell;
  if (!c || c.blank) return "There is no attendance for this day yet.";
  if (c.status === "leave" || c.status === "comp_off" || c.status === "on_duty") return `This day is already ${STATUS_LABEL[c.status]}.`;
  if (c.regularised) return "This day is regularised: it already counts the full shift.";
  const near = p.dayPunches.find((x) => Math.abs(x.getTime() - p.at.getTime()) < DUPLICATE_WINDOW_MINUTES * 60_000);
  if (near) return `There is already a punch at ${hhmm(near)}.`;
  return null;
}

/** The label a fixed punch at `at` takes among the day's punches, by position (REQ-019 #10): "In" or "Out". */
export function punchFixLabel(at: Date, dayPunches: readonly Date[]): "In" | "Out" {
  const all = [...dayPunches, at].sort((a, b) => a.getTime() - b.getTime());
  const labels = labelPunches(all);
  return labels[all.indexOf(at)] ?? "In";
}

export interface LateEarlyInput {
  day: Pick<DayResult, "status" | "inAt" | "outAt" | "openIn" | "missingPunch" | "offDayWork" | "regularised">;
  shift: { startMin: number; endMin: number };
  graceMin: number;
  isToday: boolean;
  /** IST minutes after midnight now; read only when isToday */
  nowMin: number;
}

/**
 * Late and early minutes against the shift. Grace only decides whether a day is marked; once it is,
 * the minutes count from the shift edge. null = not measured, 0 = on time.
 */
export function lateEarly(input: LateEarlyInput): { lateMin: number | null; earlyMin: number | null } {
  const { day, shift, graceMin } = input;
  if (day.status !== "present" || day.regularised || day.offDayWork || !day.inAt || shift.endMin <= shift.startMin) {
    return { lateMin: null, earlyMin: null };
  }
  const inMin = istMinutes(day.inAt);
  const lateMin = inMin > shift.startMin + graceMin ? inMin - shift.startMin : 0;
  if (!day.outAt || day.missingPunch || day.openIn || (input.isToday && input.nowMin < shift.endMin)) {
    return { lateMin, earlyMin: null };
  }
  const outMin = istMinutes(day.outAt);
  const earlyMin = outMin < shift.endMin - graceMin ? shift.endMin - outMin : 0;
  return { lateMin, earlyMin };
}

/** A comp-off can be claimed for a weekly off or holiday with both an in and an out punch. */
export function compOffClaimProblem(c: Pick<DayResult, "status" | "offDayWork" | "outAt"> & { blank?: boolean }): string | null {
  if (c.blank) return "There is no attendance for this day yet.";
  if (!c.offDayWork) return "A comp-off is for working on a weekly off or holiday. This day isn't one, or has no punch.";
  if (!c.outAt) return "The punch-out is missing on that day. Ask HR to fix it first.";
  return null;
}

export const STATUS_LABEL: Record<DayStatus, string> = {
  present: "Present",
  absent: "Absent",
  leave: "Leave",
  comp_off: "Comp-Off",
  on_duty: "On-Duty",
  off: "Off",
};

export const STATUS_CODE: Record<DayStatus, string> = {
  present: "P",
  absent: "A",
  leave: "L",
  comp_off: "CO",
  on_duty: "OD",
  off: "WO",
};

/** Every entry type, for requests and history */
export const ENTRY_LABEL: Record<EntryType, string> = {
  leave: "Leave",
  comp_off: "Comp-Off",
  on_duty: "On-Duty",
  regularise: "Regularisation",
  comp_off_claim: "Comp-Off claim",
  punch_fix: "Missed punch fix",
};

export function statusCode(r: Pick<DayResult, "status" | "offReason"> & { leaveCode?: string | null; regularised?: boolean }): string {
  if (r.regularised) return "RG";
  if (r.status === "off" && r.offReason === "holiday") return "H";
  if (r.status === "leave" && r.leaveCode) return r.leaveCode;
  return STATUS_CODE[r.status];
}

/** The five statuses Ardee asked for, in their order */
export const FIVE_STATUSES: DayStatus[] = ["present", "absent", "leave", "comp_off", "on_duty"];
