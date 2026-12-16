import {
  Briefcase,
  CalendarCheck2,
  CalendarClock,
  CalendarDays,
  FileText,
  FolderLock,
  KeyRound,
  Lock,
  AlarmClockPlus,
  Clock4,
  Network,
  ScanFace,
  ShieldCheck,
  Smartphone,
  Timer,
  Wallet,
  Fingerprint,
  type LucideIcon,
} from "lucide-react";
import { db } from "@/db";
import { Badge, Card, Flash, PageHeader } from "@/components/ui";
import { FEATURES, keyChain, loadEntitlementRows } from "@/lib/features";
import { readParams, type SearchParams } from "@/lib/params";
import { requireAdmin } from "@/lib/session";

const ICON: Record<string, LucideIcon> = {
  "employee-app": Smartphone,
  "employee-app.checkin": Fingerprint,
  "employee-app.on-duty": Briefcase,
  "employee-app.regularise": Clock4,
  "employee-app.punch-fix": AlarmClockPlus,
  managers: Network,
  "comp-off": CalendarCheck2,
  devices: ScanFace,
  overtime: Timer,
  leave: CalendarDays,
  "leave.requests": CalendarClock,
  documents: FolderLock,
  "documents.employee-view": FileText,
  payslips: Wallet,
  sso: KeyRound,
};

/**
 * What the company's plan includes. Read-only on purpose: only ROQIT staff set
 * switches, on the platform console. Nothing on this page can change them.
 */
export default async function FeaturesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdmin();
  const q = await readParams(searchParams);
  const rows = await loadEntitlementRows(db, ctx.tenantId);
  const onCount = FEATURES.filter((f) => ctx.features[f.key]).length;
  return (
    <>
      <PageHeader
        title="Plan & features"
        subtitle="What your company's plan includes. ROQIT manages these switches; to add or remove a feature, ask your ROQIT contact."
        actions={
          <Badge tone="primary" className="px-3 py-1 text-[12.5px]">
            <ShieldCheck aria-hidden className="size-3.5" />
            Managed by ROQIT
          </Badge>
        }
      />
      <Flash ok={q("ok")} err={q("err")} />

      <div className="card rise brand-surface mb-5 flex flex-wrap items-center justify-between gap-4 overflow-hidden p-5 text-white">
        <div>
          <div className="text-[12.5px] font-medium text-white/70">Your plan</div>
          <div className="num mt-1 text-2xl font-semibold tracking-tight">
            {onCount} of {FEATURES.length} features on
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs text-white/85 ring-1 ring-white/15">
          <Lock aria-hidden className="size-3.5" />
          Read-only for your team
        </div>
      </div>

      <Card flush>
        <ul className="grid divide-y divide-border md:grid-cols-2 md:divide-y-0">
          {FEATURES.map((f, i) => {
            const on = ctx.features[f.key];
            const parent = keyChain(f.key).slice(0, -1).find((k) => !ctx.features[k as keyof typeof ctx.features]);
            const own = rows.get(f.key);
            const Icon = ICON[f.key] ?? ShieldCheck;
            const child = f.key.includes(".");
            return (
              <li
                key={f.key}
                data-feature={f.key}
                className={`flex items-start gap-3.5 p-5 md:border-border ${i % 2 === 0 ? "md:border-r" : ""} ${i >= 2 ? "md:border-t" : ""}`}
              >
                <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${on ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground"}`}>
                  <Icon aria-hidden className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14px] font-semibold">{f.name}</span>
                    <Badge tone={on ? "success" : "neutral"}>
                      <span className={`size-1.5 rounded-full ${on ? "bg-status-success" : "bg-status-neutral/60"}`} />
                      {on ? "On" : "Off"}
                    </Badge>
                    {child ? <span className="text-[11px] text-muted-foreground">add-on</span> : null}
                  </div>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{f.description}</p>
                  {parent && own?.enabled !== false ? (
                    <p className="mt-1.5 text-xs text-status-warning">Needs “{FEATURES.find((x) => x.key === parent)?.name}” first.</p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="mt-3 text-xs text-muted-foreground">Changes made by ROQIT show here straight away. Menus and phone screens follow the switches.</p>
    </>
  );
}
