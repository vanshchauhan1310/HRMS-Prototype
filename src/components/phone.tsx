import Link from "next/link";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { TONE, type Tone } from "./ui";

/** A phone page title. Back comes from the layout (REQ-017), not from here. */
export function PhoneHeader({ title, sub }: { title: string; sub?: React.ReactNode }) {
  return (
    <div className="rise mb-5">
      <h1 className="text-[1.6rem] leading-tight font-semibold tracking-[-0.025em] break-words">{title}</h1>
      {sub ? <div className="mt-1 text-[13px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

/** A home-screen tile: icon, title, a line under it, and an optional big value. */
export function Tile({
  href,
  title,
  hint,
  value,
  icon: Icon,
  tone = "primary",
  wide = false,
}: {
  href: string;
  title: string;
  hint?: string;
  value?: React.ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  wide?: boolean;
}) {
  return (
    <Link href={href} className={`card rise group flex min-w-0 flex-col justify-between gap-3 p-4 transition hover:border-border-strong hover:shadow-raised active:scale-[0.98] ${wide ? "col-span-2" : ""}`}>
      <div className="flex items-start justify-between">
        {Icon ? (
          <span className={`grid size-9 place-items-center rounded-xl ${TONE[tone].soft}`}>
            <Icon aria-hidden className="size-[18px]" strokeWidth={2.1} />
          </span>
        ) : (
          <span />
        )}
        <ChevronRight aria-hidden className="size-4 text-muted-foreground/60 transition group-hover:translate-x-0.5" />
      </div>
      <div>
        {value !== undefined ? <div className="num text-xl leading-none font-semibold tracking-[-0.02em]">{value}</div> : null}
        <div className={`${value !== undefined ? "mt-1.5 text-[12.5px] font-medium text-muted-foreground" : "text-[14px] font-semibold"}`}>{title}</div>
        {hint ? <div className="mt-0.5 text-xs leading-snug break-words text-muted-foreground">{hint}</div> : null}
      </div>
    </Link>
  );
}
