"use client";

import { useEffect, useState, useTransition } from "react";
import { Fingerprint, Loader2 } from "lucide-react";
import { phonePunchAction } from "@/app/actions/phone";

/** A select that submits its form when changed (filters). */
export function AutoSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}

/** A date or month input that submits its form when changed. */
export function AutoInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} onChange={(e) => e.currentTarget.value && e.currentTarget.form?.requestSubmit()} />;
}

/** The big check-in / check-out button on the phone. */
export function CheckInButton({ label }: { label: string }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [locating, setLocating] = useState(false);

  function punch() {
    setResult(null);
    if (!("geolocation" in navigator)) {
      setResult({ ok: false, message: "This phone can't share its location." });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        start(async () => {
          const r = await phonePunchAction({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
          setResult(r);
          if (r.ok) setTimeout(() => window.location.reload(), 1200);
        });
      },
      (err) => {
        setLocating(false);
        setResult({
          ok: false,
          message: err.code === err.PERMISSION_DENIED ? "Location is blocked. Allow location for this app in the phone settings, then try again." : "Couldn't get your location. Step outside or try again.",
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  const busy = pending || locating;
  return (
    <div>
      <button
        type="button"
        onClick={punch}
        disabled={busy}
        className="group relative flex w-full items-center justify-center gap-3 overflow-hidden rounded-2xl bg-[linear-gradient(135deg,oklch(0.55_0.21_272),oklch(0.46_0.2_262))] py-5 text-lg font-semibold text-white shadow-glow transition active:scale-[0.985] disabled:opacity-70"
      >
        <span className="absolute inset-0 bg-[radial-gradient(80%_120%_at_50%_0%,oklch(1_0_0/0.22),transparent_60%)]" />
        <span className="relative grid size-9 place-items-center rounded-full bg-white/15 ring-1 ring-white/25">
          {busy ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <Fingerprint aria-hidden className="size-5" />}
        </span>
        <span className="relative">{locating ? "Finding your location…" : pending ? "Saving…" : label}</span>
      </button>
      {result ? (
        <p
          role={result.ok ? "status" : "alert"}
          className={`rise mt-3 rounded-xl px-3.5 py-2.5 text-[13px] font-medium ${result.ok ? "bg-status-success-soft text-status-success" : "bg-status-danger-soft text-status-danger"}`}
        >
          {result.message}
        </p>
      ) : null}
    </div>
  );
}

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function hm(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
}

/**
 * The live work timer on the phone home: counts up from the first punch while the employee is in,
 * stops at the last punch once they are out, and counts down what is left of the shift.
 * `now` is the server's time, so the first render matches the server; it ticks after that.
 */
export function WorkTimer({
  inAt,
  outAt,
  shiftMinutes,
  shiftLabel,
  now,
  note,
  regulariseHref,
}: {
  inAt: string | null;
  outAt: string | null;
  shiftMinutes: number;
  shiftLabel: string;
  now: number;
  /** Instead of a timer: "On leave today", "Weekly off" … */
  note?: string | null;
  /** Shown when the day ended short of the shift */
  regulariseHref?: string | null;
}) {
  const [t, setT] = useState(now);
  const running = !!inAt && !outAt && !note;
  useEffect(() => {
    if (!running) return;
    setT(Date.now());
    const id = setInterval(() => setT(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  const start = inAt ? Date.parse(inAt) : null;
  const end = outAt ? Date.parse(outAt) : t;
  const workedMs = start ? Math.max(0, end - start) : 0;
  const workedMin = workedMs / 60000;
  const share = Math.min(1, workedMin / Math.max(1, shiftMinutes));
  const left = shiftMinutes - workedMin;
  const R = 34;
  const C = 2 * Math.PI * R;

  let headline = "Not checked in yet";
  let sub = `Your shift: ${shiftLabel}`;
  if (note) {
    headline = note;
    sub = `Shift ${shiftLabel}`;
  } else if (running) {
    headline = "Working now";
    sub = left > 0 ? `${hm(left)} left in your shift` : `Shift done · ${hm(-left)} extra`;
  } else if (start) {
    headline = "Worked today";
    sub = left > 0 ? `${hm(left)} short of your shift` : `Shift done${left < 0 ? ` · ${hm(-left)} extra` : ""}`;
  }

  return (
    <div className="mt-5 flex items-center gap-4 rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/15 backdrop-blur">
      <div className="relative grid size-[84px] shrink-0 place-items-center">
        <svg viewBox="0 0 84 84" className="absolute inset-0 -rotate-90" aria-hidden>
          <circle cx="42" cy="42" r={R} fill="none" stroke="oklch(1 0 0 / 0.16)" strokeWidth="7" />
          <circle
            cx="42"
            cy="42"
            r={R}
            fill="none"
            stroke={share >= 1 ? "oklch(0.86 0.15 155)" : "oklch(1 0 0 / 0.95)"}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - share)}
            style={{ transition: "stroke-dashoffset 0.9s linear" }}
          />
        </svg>
        <span className="num relative text-[15px] font-semibold">{start && !note ? `${Math.round(share * 100)}%` : "—"}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-white/70 uppercase">
          {running ? (
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-300 opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-300" />
            </span>
          ) : null}
          {headline}
        </div>
        {start && !note ? (
          <div className="num mt-0.5 text-[1.75rem] leading-none font-semibold tracking-[-0.02em]" aria-live="off" data-worked={Math.floor(workedMs / 1000)}>
            {clock(workedMs)}
          </div>
        ) : null}
        <div className="mt-1.5 text-[12.5px] text-white/80">{sub}</div>
        {regulariseHref && start && !running && !note && left > 0 ? (
          <a href={regulariseHref} className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11.5px] font-semibold ring-1 ring-white/25">
            Left early? Regularise
          </a>
        ) : null}
      </div>
    </div>
  );
}
