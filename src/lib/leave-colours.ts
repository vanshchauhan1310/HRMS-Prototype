// The colour assigned to each leave / day code (REQ-028), used by chips, the phone calendar and its legend.
// Full class strings so Tailwind keeps them.

export interface LeaveToneClasses {
  chip: string;
  bar: string;
}

const PRIMARY: LeaveToneClasses = { chip: "bg-primary-soft text-primary ring-primary/20", bar: "bg-primary" };
const TEAL: LeaveToneClasses = { chip: "bg-teal-soft text-teal ring-teal/20", bar: "bg-teal" };
const ROSE: LeaveToneClasses = { chip: "bg-rose-soft text-rose ring-rose/20", bar: "bg-rose" };
const PROGRESS: LeaveToneClasses = { chip: "bg-status-progress-soft text-status-progress ring-status-progress/20", bar: "bg-status-progress" };
const ORANGE: LeaveToneClasses = { chip: "bg-orange-soft text-orange ring-orange/20", bar: "bg-orange" };
const NEUTRAL: LeaveToneClasses = { chip: "bg-muted text-foreground/80 ring-border", bar: "bg-status-neutral" };

/** For any other HR-defined code (ML, LOP …): one of these, fixed per code. */
const EXTRA: LeaveToneClasses[] = [
  { chip: "bg-lime-soft text-lime ring-lime/20", bar: "bg-lime" },
  { chip: "bg-sky-soft text-sky ring-sky/20", bar: "bg-sky" },
  { chip: "bg-fuchsia-soft text-fuchsia ring-fuchsia/20", bar: "bg-fuchsia" },
  { chip: "bg-status-warning-soft text-status-warning ring-status-warning/20", bar: "bg-status-warning" },
  { chip: "bg-status-info-soft text-status-info ring-status-info/20", bar: "bg-status-info" },
];

export function leaveTone(code: string): LeaveToneClasses {
  const c = code.trim().toUpperCase();
  switch (c) {
    case "PL":
    case "EL":
      return PRIMARY;
    case "CL":
      return TEAL;
    case "SL":
      return ROSE;
    case "CO":
      return PROGRESS;
    case "OD":
      return ORANGE;
    case "":
      return NEUTRAL;
    default: {
      let h = 0;
      for (const ch of c) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      return EXTRA[h % EXTRA.length];
    }
  }
}
