import Link from "next/link";
import { AlertCircle, CheckCircle2, Inbox, type LucideIcon } from "lucide-react";
import type { DayStatus } from "@/db/schema";
import { STATUS_LABEL } from "@/lib/rules";

export function PageHeader({
  title,
  subtitle,
  actions,
  eyebrow,
}: {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    <div className="rise mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? <div className="eyebrow mb-1.5">{eyebrow}</div> : null}
        <h1 className="text-[1.6rem] leading-tight font-semibold tracking-[-0.02em] text-foreground">{title}</h1>
        {subtitle ? <p className="mt-1 text-[13.5px] text-muted-foreground">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Flash({ ok, err }: { ok?: string; err?: string }) {
  if (!ok && !err) return null;
  const Icon = err ? AlertCircle : CheckCircle2;
  return (
    <div
      role={err ? "alert" : "status"}
      className={`rise mb-5 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13.5px] font-medium shadow-card ${
        err ? "border-status-danger/20 bg-status-danger-soft text-status-danger" : "border-status-success/20 bg-status-success-soft text-status-success"
      }`}
    >
      <Icon aria-hidden className="mt-px size-4 shrink-0" strokeWidth={2.25} />
      <span className="whitespace-pre-line">{err ?? ok}</span>
    </div>
  );
}

export function Card({
  title,
  subtitle,
  children,
  className = "",
  actions,
  flush = false,
  icon: Icon,
}: {
  title?: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  actions?: React.ReactNode;
  /** No padding around the body: for tables and lists that run to the edges */
  flush?: boolean;
  icon?: LucideIcon;
}) {
  return (
    <section className={`card rise ${className}`}>
      {title ? (
        <div className="flex items-center justify-between gap-3 border-b border-border/80 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {Icon ? (
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                <Icon aria-hidden className="size-4" />
              </span>
            ) : null}
            <div className="min-w-0">
              <h2 className="truncate text-[14.5px] font-semibold tracking-[-0.005em]">{title}</h2>
              {subtitle ? <div className="text-xs text-muted-foreground">{subtitle}</div> : null}
            </div>
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={flush ? "" : "p-5"}>{children}</div>
    </section>
  );
}

export const STATUS_TONE: Record<DayStatus, string> = {
  present: "bg-status-success-soft text-status-success",
  absent: "bg-status-danger-soft text-status-danger",
  leave: "bg-status-info-soft text-status-info",
  comp_off: "bg-status-progress-soft text-status-progress",
  on_duty: "bg-orange-soft text-orange",
  off: "bg-status-neutral-soft text-status-neutral",
};

const DOT: Record<DayStatus, string> = {
  present: "bg-status-success",
  absent: "bg-status-danger",
  leave: "bg-status-info",
  comp_off: "bg-status-progress",
  on_duty: "bg-orange",
  off: "bg-status-neutral/60",
};

export function StatusPill({
  status,
  missing,
  offReason,
  leaveCode,
  regularised,
}: {
  status: DayStatus;
  missing?: boolean;
  offReason?: string | null;
  leaveCode?: string | null;
  regularised?: boolean;
}) {
  if (regularised) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-status-success-soft px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-status-success ring-1 ring-status-success/25 ring-inset">
        <span className="size-1.5 rounded-full bg-status-success" />
        Regularised
      </span>
    );
  }
  if (missing) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-status-danger-soft px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-status-danger ring-1 ring-status-danger/30 ring-inset">
        <span className="size-1.5 animate-pulse rounded-full bg-status-danger" />
        Missing punch
      </span>
    );
  }
  const label = status === "off" ? (offReason === "holiday" ? "Holiday" : "Weekly off") : status === "leave" && leaveCode ? `Leave · ${leaveCode}` : STATUS_LABEL[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${STATUS_TONE[status]}`}>
      <span className={`size-1.5 rounded-full ${DOT[status]}`} />
      {label}
    </span>
  );
}

export type Tone = "primary" | "success" | "danger" | "info" | "progress" | "teal" | "orange" | "warning" | "neutral";

export const TONE: Record<Tone, { text: string; soft: string; solid: string }> = {
  primary: { text: "text-primary", soft: "bg-primary-soft text-primary", solid: "bg-primary" },
  success: { text: "text-status-success", soft: "bg-status-success-soft text-status-success", solid: "bg-status-success" },
  danger: { text: "text-status-danger", soft: "bg-status-danger-soft text-status-danger", solid: "bg-status-danger" },
  info: { text: "text-status-info", soft: "bg-status-info-soft text-status-info", solid: "bg-status-info" },
  progress: { text: "text-status-progress", soft: "bg-status-progress-soft text-status-progress", solid: "bg-status-progress" },
  teal: { text: "text-teal", soft: "bg-teal-soft text-teal", solid: "bg-teal" },
  orange: { text: "text-orange", soft: "bg-orange-soft text-orange", solid: "bg-orange" },
  warning: { text: "text-status-warning", soft: "bg-status-warning-soft text-status-warning", solid: "bg-status-warning" },
  neutral: { text: "text-foreground", soft: "bg-muted text-muted-foreground", solid: "bg-status-neutral" },
};

/** A headline number. `share` (0–1) draws a thin bar under it. */
export function Kpi({
  label,
  value,
  tone = "neutral",
  href,
  hint,
  icon: Icon,
  share,
}: {
  label: string;
  value: React.ReactNode;
  tone?: Tone;
  href?: string;
  hint?: string;
  icon?: LucideIcon;
  share?: number;
}) {
  const t = TONE[tone];
  const body = (
    <div className={`card rise group relative h-full overflow-hidden p-4 ${href ? "transition hover:-translate-y-0.5 hover:shadow-raised" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-[12.5px] font-medium text-muted-foreground">{label}</div>
        {Icon ? (
          <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${t.soft}`}>
            <Icon aria-hidden className="size-4" strokeWidth={2.2} />
          </span>
        ) : null}
      </div>
      <div className={`num mt-2 text-[1.85rem] leading-none font-semibold tracking-[-0.03em] ${tone === "neutral" ? "text-foreground" : t.text}`}>{value}</div>
      {hint ? <div className="mt-2 text-xs text-muted-foreground">{hint}</div> : null}
      {share !== undefined ? (
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-muted">
          <div className={`h-full rounded-full ${t.solid}`} style={{ width: `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Empty({ children, icon: Icon = Inbox }: { children: React.ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong/70 bg-muted/30 px-4 py-10 text-center text-[13.5px] text-muted-foreground">
      <span className="grid size-10 place-items-center rounded-full bg-card shadow-card">
        <Icon aria-hidden className="size-5 text-muted-foreground" />
      </span>
      <div>{children}</div>
    </div>
  );
}

export function Field({ label, children, className = "", hint }: { label: string; children: React.ReactNode; className?: string; hint?: React.ReactNode }) {
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

export function MonthBadge({ state }: { state: "open" | "verified" | "locked" }) {
  const tone =
    state === "locked" ? "bg-status-neutral-soft text-status-neutral" : state === "verified" ? "bg-status-info-soft text-status-info" : "bg-status-warning-soft text-status-warning";
  const dot = state === "locked" ? "bg-status-neutral" : state === "verified" ? "bg-status-info" : "bg-status-warning";
  const label = state === "locked" ? "Locked" : state === "verified" ? "Verified" : "Open";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>
      <span className={`size-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

/** A small coloured label. */
export function Badge({ children, tone = "neutral", className = "" }: { children: React.ReactNode; tone?: Tone; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${TONE[tone].soft} ${className}`}>{children}</span>;
}

const AVATAR_HUES = [268, 250, 200, 165, 140, 95, 60, 30, 5, 330, 300, 285];

/** Initials in a soft circle; the colour follows the name, so a person always looks the same. */
export function Avatar({ name, size = 32, className = "", square = false }: { name: string; size?: number; className?: string; square?: boolean }) {
  const parts = name.trim().split(/\s+/);
  const initials = ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = AVATAR_HUES[h % AVATAR_HUES.length];
  return (
    <span
      aria-hidden
      className={`inline-grid shrink-0 place-items-center font-semibold tracking-tight ${square ? (size >= 48 ? "rounded-2xl" : "rounded-lg") : "rounded-full"} ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.38)),
        background: `oklch(0.94 0.045 ${hue})`,
        color: `oklch(0.42 0.13 ${hue})`,
        boxShadow: `inset 0 0 0 1px oklch(0.85 0.06 ${hue} / 0.6)`,
      }}
    >
      {initials}
    </span>
  );
}

/** Name + ID with an avatar, for tables and lists. */
export function Person({ name, code, sub, href, size = 30 }: { name: string; code?: string; sub?: React.ReactNode; href?: string; size?: number }) {
  const title = href ? (
    <Link className="link font-semibold text-foreground hover:text-primary" href={href}>
      {name}
    </Link>
  ) : (
    <span className="font-semibold">{name}</span>
  );
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar name={name} size={size} />
      <span className="min-w-0 leading-tight">
        <span className="block truncate">{title}</span>
        {code || sub ? (
          <span className="block truncate text-xs text-muted-foreground">
            {code}
            {code && sub ? " · " : ""}
            {sub}
          </span>
        ) : null}
      </span>
    </span>
  );
}

/** Label / value pairs. */
export function Facts({ items, cols = 2 }: { items: [string, React.ReactNode][]; cols?: 1 | 2 | 3 }) {
  const grid = cols === 3 ? "sm:grid-cols-3" : cols === 2 ? "sm:grid-cols-2" : "";
  return (
    <dl className={`grid gap-x-6 gap-y-3.5 ${grid}`}>
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className="mt-0.5 truncate text-[13.5px] font-medium">{v || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
