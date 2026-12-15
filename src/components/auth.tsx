import Image from "next/image";
import { CalendarCheck2, Fingerprint, ShieldCheck, WalletCards, type LucideIcon } from "lucide-react";

const POINTS: [LucideIcon, string, string][] = [
  [Fingerprint, "Face devices and phone check-in", "Every punch from every unit and site, in one place."],
  [CalendarCheck2, "Leave that adds up", "PL, CL and SL balances, requests and approvals."],
  [WalletCards, "Month closed, payroll ready", "Verify, lock and export. Payslips straight to the phone."],
];

/** Sign-in screen: a brand panel on the left (laptop), the form on the right. */
export function AuthShell({ children, eyebrow, dark = false }: { children: React.ReactNode; eyebrow: string; dark?: boolean }) {
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="brand-surface relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col">
        <div className="brand-grid absolute inset-0" />
        <div className="relative flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-2xl bg-white shadow-[0_10px_30px_-10px_oklch(0.2_0.1_270/0.8)]">
            <Image src="/roqit-logo.png" alt="" width={28} height={28} />
          </span>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold tracking-[-0.01em]">ROQIT HRMS</div>
            <div className="text-xs text-white/60">{eyebrow}</div>
          </div>
        </div>
        <div className="relative mt-auto max-w-md">
          <h2 className="text-[2.35rem] leading-[1.1] font-semibold tracking-[-0.035em]">
            {dark ? "Every company, every switch, one console." : "Your people, on time. Every unit, every site."}
          </h2>
          <ul className="mt-9 space-y-5">
            {POINTS.map(([Icon, title, text]) => (
              <li key={title} className="flex gap-3.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 ring-1 ring-white/15 backdrop-blur">
                  <Icon aria-hidden className="size-[18px]" />
                </span>
                <span>
                  <span className="block text-[14px] font-semibold">{title}</span>
                  <span className="block text-[13px] text-white/65">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="relative mt-12 flex items-center gap-2 text-xs text-white/55">
          <ShieldCheck aria-hidden className="size-4" />
          Signed, single-use sign-in from ROQIT · data stays with your company
        </div>
      </section>
      <section className={`flex items-center justify-center p-6 sm:p-10 ${dark ? "bg-[oklch(0.975_0.005_270)]" : ""}`}>
        <div className="rise w-full max-w-[380px]">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <Image src="/roqit-logo.png" alt="" width={32} height={32} />
            <div className="leading-tight">
              <div className="text-[15px] font-semibold">ROQIT HRMS</div>
              <div className="text-xs text-muted-foreground">{eyebrow}</div>
            </div>
          </div>
          {children}
        </div>
      </section>
    </main>
  );
}
