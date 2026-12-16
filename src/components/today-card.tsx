"use client";

// Today's self card on the phone home (REQ-018): the live worked figure,
// counts, breaks, every punch as an In/Out chip with its source, late/early and OT.
import type { ReactNode } from "react";
import { Monitor, PenLine, ScanFace, Smartphone, type LucideIcon } from "lucide-react";
import { WorkTimer } from "@/components/client";
import { countsLine, type PunchSource, type TimelineChip } from "@/lib/today";

const SOURCE_MARK: Record<PunchSource, { icon: LucideIcon; name: string }> = {
  device: { icon: ScanFace, name: "Device" },
  phone: { icon: Smartphone, name: "Phone" },
  manual: { icon: PenLine, name: "Manual" },
  web: { icon: Monitor, name: "Web" },
};

function hm(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
}

export interface TodayCardData {
  chips: TimelineChip[];
  ins: number;
  outs: number;
  closedMin: number;
  /** ISO time of the open check-in, else null */
  openSince: string | null;
  breakMin: number;
  shiftMinutes: number;
  shiftLabel: string;
  lateMin: number | null;
  earlyMin: number | null;
  /** Today's OT, only when the overtime switch is on and the employee earns OT; else null */
  overtimeMin: number | null;
  /** "On leave today" … instead of the timer */
  note: string | null;
  regulariseHref?: string | null;
  /** "Missed a punch? Fix it" (REQ-019 #9), when the switch is on and a day needs it */
  fixHref?: string | null;
}

export function TodayCard({
  data,
  now,
  header,
  footer,
}: {
  data: TodayCardData;
  /** The server's time, so the first render matches */
  now: number;
  /** Above the timer: the greeting */
  header?: ReactNode;
  /** Below the details: the In / Out / Today strip on the phone */
  footer?: ReactNode;
}) {
  const d = data;
  const details = d.chips.length > 0 || !d.note;
  const body = (
    <>
      {header}
      <WorkTimer
        closedMin={d.closedMin}
        openSince={d.openSince}
        shiftMinutes={d.shiftMinutes}
        shiftLabel={d.shiftLabel}
        now={now}
        note={d.note}
        regulariseHref={d.regulariseHref ?? null}
        showOf
        overtimeMin={d.overtimeMin}
      />
      {details ? (
        <div className="mt-3 space-y-2 px-0.5">
          <p className="text-[12.5px] font-medium text-white/85">
            {countsLine(d)}
            {d.breakMin > 0 ? ` · Breaks ${hm(d.breakMin)}` : ""}
          </p>
          {d.chips.length ? (
            <ul className="flex min-w-0 flex-wrap gap-1.5" aria-label="Today's punches">
              {d.chips.map((c) => {
                const mark = SOURCE_MARK[c.source];
                return (
                  <li
                    key={c.key}
                    title={mark.name}
                    className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-[12px] font-semibold ring-1 ring-white/20"
                  >
                    <span className="text-white/70">{c.label}</span>
                    <span className="num">{c.time}</span>
                    <mark.icon aria-hidden className="size-3.5 text-white/65" />
                    <span className="sr-only">({mark.name})</span>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {(d.lateMin ?? 0) > 0 || (d.earlyMin ?? 0) > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {(d.lateMin ?? 0) > 0 ? <span className="rounded-full bg-status-warning-soft px-2.5 py-1 text-[12px] font-semibold text-status-warning">Late {d.lateMin} min</span> : null}
              {(d.earlyMin ?? 0) > 0 ? (
                <span className="rounded-full bg-status-warning-soft px-2.5 py-1 text-[12px] font-semibold text-status-warning">Left early {d.earlyMin} min</span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {d.fixHref ? (
        <a href={d.fixHref} className="hit mt-3 inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[12px] font-semibold ring-1 ring-white/25">
          Missed a punch? Fix it ›
        </a>
      ) : null}
      {footer}
    </>
  );

  return (
    <section className="rise brand-surface relative overflow-hidden rounded-[1.6rem] p-5 text-white shadow-glow">
      <div className="brand-grid pointer-events-none absolute inset-0" />
      <div className="relative">{body}</div>
    </section>
  );
}
