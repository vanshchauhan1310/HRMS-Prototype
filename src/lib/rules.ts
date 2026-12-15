// The attendance rules (plan section 4). Pure: no database, no clock.
import type { DayStatus, EntryType } from "@/db/schema";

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
  /** Today is still running: one punch means "in, not out yet", not a missing punch */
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

export function otFromExtra(extraMinutes: number, rule: OtRule = DEFAULT_OT_RULE): number {
  if (extraMinutes <= 0 || extraMinutes < rule.minMinutes) return 0;
  const step = Math.max(1, rule.stepMinutes);
  return Math.floor(extraMinutes / step) * step;
}

export function computeDay(input: DayInput): DayResult {
  const ps = dedupePunches(input.punches);
  const inAt = ps[0] ?? null;
  const outAt = ps.length >= 2 ? ps[ps.length - 1] : null;
  const workedMin = inAt && outAt ? Math.round((outAt.getTime() - inAt.getTime()) / 60_000) : 0;
  const onePunch = ps.length === 1 && !input.isToday;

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
    };
  }
  // 4. Any punch: present, also on an off day.
  const otMin = input.ot && outAt ? otFromExtra(workedMin - input.shiftMinutes, input.ot) : 0;
  return {
    status: "present",
    inAt,
    outAt,
    workedMin,
    otMin,
    missingPunch: onePunch,
    offReason: input.off,
    offDayWork: input.off !== null,
    leaveCode: null,
    regularised: false,
  };
}

/**
 * Why a day can't be regularised, or null when it can: a working day with an in-punch where the
 * punch-out is missing, or the hours are at least REGULARISE_SHORT_MINUTES short of the shift.
 */
export function regulariseProblem(
  c: Pick<DayResult, "status" | "inAt" | "outAt" | "workedMin" | "offDayWork" | "regularised"> & { blank?: boolean },
  shiftMinutes: number,
): string | null {
  if (c.blank) return "There is no attendance for this day yet.";
  if (c.regularised) return "This day is already regularised.";
  if (c.status === "leave" || c.status === "comp_off" || c.status === "on_duty") return `This day is already ${STATUS_LABEL[c.status]}.`;
  if (c.status === "off" || c.offDayWork) return "There is no shift on a weekly off or holiday: nothing to regularise.";
  if (c.status === "absent" || !c.inAt) return "There is no punch on this day. Ask for leave or on-duty instead.";
  if (c.outAt && c.workedMin > shiftMinutes - REGULARISE_SHORT_MINUTES) {
    return `The hours on this day are within ${REGULARISE_SHORT_MINUTES} minutes of the full shift: nothing to regularise.`;
  }
  return null;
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
};

export function statusCode(r: Pick<DayResult, "status" | "offReason"> & { leaveCode?: string | null; regularised?: boolean }): string {
  if (r.regularised) return "RG";
  if (r.status === "off" && r.offReason === "holiday") return "H";
  if (r.status === "leave" && r.leaveCode) return r.leaveCode;
  return STATUS_CODE[r.status];
}

/** The five statuses Ardee asked for, in their order */
export const FIVE_STATUSES: DayStatus[] = ["present", "absent", "leave", "comp_off", "on_duty"];
