import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import Link from "next/link";
import { CalendarPlus, CalendarRange, ChevronDown, Eye, FileText, FolderLock, History, Network, Palmtree, Smartphone, Upload, UserRound, Wallet } from "lucide-react";
import { notFound } from "next/navigation";
import { setLeaveOpeningAction } from "@/app/actions/config";
import { applyLeaveAction } from "@/app/actions/hr";
import { removeDocumentAction, replaceDocumentAction, uploadDocumentAction } from "@/app/actions/files";
import { db } from "@/db";
import { auditLog, documentTypes, documents, payslips, shifts, users } from "@/db/schema";
import { LeaveFields } from "@/components/apply-leave";
import { EmployeeForm } from "@/components/employee-form";
import { LeaveTable } from "@/components/leave-table";
import { Avatar, Badge, Card, Empty, Field, Flash } from "@/components/ui";
import { loadSheet, totalsOf } from "@/lib/attendance";
import { employeeInScope } from "@/lib/hrctx";
import { leaveChoice, leaveYearLabel, loadLeaveBook } from "@/lib/leave";
import { hasUsableMobile, maskMobile } from "@/lib/otp";
import { directReports, managerChoices, reportingChain } from "@/lib/people";
import { qs, readParams, type SearchParams } from "@/lib/params";
import { isOwnRecord, UserError } from "@/lib/scope";
import { requireHr } from "@/lib/session";
import { dateLabel, duration, monthLabel, monthOf } from "@/lib/time";

const when = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default async function EmployeePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireHr();
  const q = await readParams(searchParams);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let emp;
  try {
    emp = await employeeInScope(db, ctx, id);
  } catch (e) {
    if (e instanceof UserError) notFound();
    throw e;
  }
  const f = ctx.features;
  const category = ctx.categoryById.get(emp.categoryId);
  const shiftRows = await db.select().from(shifts).where(and(eq(shifts.tenantId, ctx.tenantId), inArray(shifts.unitId, ctx.allowed)));
  const month = monthOf(ctx.today);
  const sheet = await loadSheet(db, { tenantId: ctx.tenantId, unitIds: [emp.unitId], from: `${month}-01`, to: ctx.today, today: ctx.today, employeeIds: [emp.id] });
  const t = totalsOf(sheet.cells.get(emp.id));
  const earnsOt = sheet.otCategoryIds.has(emp.categoryId);
  const history = await db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, ctx.tenantId), eq(auditLog.employeeId, emp.id)))
    .orderBy(desc(auditLog.at))
    .limit(15);

  const [chain, team, choices] = f.managers
    ? await Promise.all([reportingChain(db, emp), directReports(db, ctx.tenantId, emp.id), managerChoices(db, ctx.tenantId)])
    : [[], [], undefined];
  const unitNameOf = new Map((choices ?? []).map((c) => [c.id, c.unitName]));

  const book = f.leave ? await loadLeaveBook(db, ctx.tenantId, [emp], ctx.today) : null;
  const leaveRows = book?.rows.get(emp.id) ?? [];
  // REQ-011: HR applies leave here for any active employee in its units, except its own linked record.
  const canApply = emp.active && !isOwnRecord(ctx.user, emp.id);
  const typed = !!book && leaveChoice(f, category, book.types).kind === "typed";

  const docTypes = f.documents
    ? await db.select().from(documentTypes).where(and(eq(documentTypes.tenantId, ctx.tenantId), eq(documentTypes.active, true))).orderBy(asc(documentTypes.sort), asc(documentTypes.name))
    : [];
  const docRows = f.documents
    ? await db
        .select({ d: documents, type: documentTypes.name, by: users.name })
        .from(documents)
        .innerJoin(documentTypes, eq(documentTypes.id, documents.typeId))
        .leftJoin(users, eq(users.id, documents.uploadedBy))
        .where(and(eq(documents.tenantId, ctx.tenantId), eq(documents.employeeId, emp.id), isNull(documents.deletedAt)))
        .orderBy(asc(documentTypes.sort), desc(documents.uploadedAt))
    : [];
  const current = docRows.filter((r) => !r.d.replacedAt);
  const olderOf = (docId: string) => {
    const out: typeof docRows = [];
    let next = docRows.find((r) => r.d.id === docId)?.d.replacesId;
    while (next) {
      const r = docRows.find((x) => x.d.id === next);
      if (!r) break;
      out.push(r);
      next = r.d.replacesId;
    }
    return out;
  };

  const slips = f.payslips
    ? await db
        .select()
        .from(payslips)
        .where(and(eq(payslips.tenantId, ctx.tenantId), eq(payslips.employeeId, emp.id), isNull(payslips.replacedAt)))
        .orderBy(desc(payslips.month))
        .limit(24)
    : [];

  return (
    <>
      <section className="card rise relative mb-5 overflow-hidden">
        <div className="brand-surface relative h-24 overflow-hidden">
          <div className="brand-grid absolute inset-0" />
        </div>
        <div className="flex flex-wrap items-end justify-between gap-4 px-6 pb-5">
          <div className="relative -mt-10 flex min-w-0 items-end gap-4">
            <span className="rounded-full bg-card p-1 shadow-raised">
              <Avatar name={emp.name} size={80} />
            </span>
            <div className="min-w-0 pb-1">
              <h1 className="truncate text-[1.6rem] leading-tight font-semibold tracking-[-0.02em]">{emp.name}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
                <span className="font-mono text-foreground/80">{emp.code}</span>
                <span>·</span>
                <span>{category?.name ?? ""}</span>
                {emp.active ? (
                  <Badge tone="success">
                    <span className="size-1.5 rounded-full bg-status-success" />
                    Active
                  </Badge>
                ) : (
                  <Badge tone="neutral">left</Badge>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link className="btn" href={`/attendance/day${qs({ e: emp.id, d: ctx.today })}`}>
              <CalendarRange aria-hidden className="size-4" />
              Today’s punches
            </Link>
            <Link className="btn" href={`/register${qs({ unit: emp.unitId, month })}`}>
              Month register
            </Link>
          </div>
        </div>
        <dl className={`grid grid-cols-2 gap-px border-t border-border bg-border ${f.managers ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
          {(
            [
              ["Unit", ctx.units.find((u) => u.id === emp.unitId)?.name ?? "—"],
              ["Department", emp.department || "—"],
              ["Designation", emp.designation || "—"],
              ["Joined", emp.joiningDate ? dateLabel(emp.joiningDate) : "—"],
              ...(f.managers ? [["Reports to", chain[0]?.name ?? "No manager set"]] : []),
            ] as [string, string][]
          ).map(([k, v]) => (
            <div key={k} className="bg-card px-6 py-3">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="mt-0.5 truncate text-[13.5px] font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      <Flash ok={q("ok")} err={q("err")} />
      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <Card title="Details" icon={UserRound} subtitle="Changes are kept in the history">
            <EmployeeForm employee={emp} units={ctx.units} shifts={shiftRows} categories={ctx.categories} phoneCheckin={f["employee-app.checkin"]} managers={choices} />
          </Card>

          {canApply ? (
            <Card title="Apply leave" icon={CalendarPlus} subtitle={typed ? "Checked against the balance; approved at once" : "Plain leave, no balance kept; approved at once"}>
              <LeaveFields action={applyLeaveAction} back={`/employees/${emp.id}`} employeeId={emp.id} rows={typed ? leaveRows : []} today={ctx.today} />
            </Card>
          ) : null}

          {book && category?.leave ? (
            <Card title={`Leave · ${leaveYearLabel(book.year, book.startMonth)}`} icon={Palmtree} subtitle="Got, taken, pending and what is left">
              {leaveRows.length === 0 ? <Empty>No leave type applies to the {category.name} category.</Empty> : <LeaveTable rows={leaveRows} />}
              {ctx.isAdmin && leaveRows.length ? (
                <form action={setLeaveOpeningAction} className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4">
                  <input type="hidden" name="employeeId" value={emp.id} />
                  <input type="hidden" name="year" value={book.year} />
                  <Field label="Set opening balance">
                    <select name="leaveTypeId" className="input w-32">
                      {leaveRows.map((r) => (
                        <option key={r.type.id} value={r.type.id}>
                          {r.type.code}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Days">
                    <input name="days" type="number" step="0.5" min="0" max="365" required className="input w-24" />
                  </Field>
                  <Field label="Reason" className="min-w-56 flex-1">
                    <input name="reason" required minLength={3} placeholder="e.g. Balance carried from Pagar Book" className="input" />
                  </Field>
                  <button className="btn">Save</button>
                </form>
              ) : null}
            </Card>
          ) : null}

          {f.documents ? (
            <Card title="Documents" icon={FolderLock} subtitle={`${current.length} on file`}>
              {current.length === 0 ? (
                <Empty icon={FileText}>No documents yet.</Empty>
              ) : (
                <ul className="divide-y divide-border">
                  {current.map((r) => {
                    const older = olderOf(r.d.id);
                    return (
                      <li key={r.d.id} className="py-3 first:pt-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-3 text-sm">
                            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-status-danger-soft text-status-danger">
                              <FileText aria-hidden className="size-4" />
                            </span>
                            <div className="min-w-0">
                            <span className="font-semibold">{r.d.title}</span> <span className="text-muted-foreground">· {r.type}</span>
                            <div className="text-xs text-muted-foreground">
                              {r.d.fileName} · {kb(r.d.sizeBytes)} · {r.by ?? "—"}, {when(r.d.uploadedAt)}
                              {older.length ? ` · version ${older.length + 1}` : ""}
                            </div>
                            </div>
                          </div>
                          <a className="btn h-8 text-xs" href={`/api/files/doc/${r.d.id}`} target="_blank" rel="noreferrer">
                            <Eye aria-hidden className="size-3.5" />
                            View
                          </a>
                        </div>
                        <details className="mt-2 ml-12 text-xs">
                          <summary className="link cursor-pointer">Replace or remove{older.length ? `, ${older.length} older version${older.length === 1 ? "" : "s"}` : ""}</summary>
                          <div className="mt-2 space-y-2">
                            <form action={replaceDocumentAction} className="flex flex-wrap items-end gap-2">
                              <input type="hidden" name="employeeId" value={emp.id} />
                              <input type="hidden" name="documentId" value={r.d.id} />
                              <input type="file" name="file" required accept=".pdf,.jpg,.jpeg,.png" className="text-xs" />
                              <input name="note" placeholder="What changed? (optional)" className="input h-8 w-48 text-xs" />
                              <button className="btn h-8 text-xs">Upload new version</button>
                            </form>
                            <form action={removeDocumentAction} className="flex flex-wrap items-end gap-2">
                              <input type="hidden" name="employeeId" value={emp.id} />
                              <input type="hidden" name="documentId" value={r.d.id} />
                              <input name="reason" required minLength={3} placeholder="Why remove?" className="input h-8 w-48 text-xs" />
                              <button className="btn-danger h-8 text-xs">Remove</button>
                            </form>
                            {older.length ? (
                              <ul className="space-y-1">
                                {older.map((o) => (
                                  <li key={o.d.id}>
                                    <a className="link" href={`/api/files/doc/${o.d.id}`} target="_blank" rel="noreferrer">
                                      {o.d.fileName}
                                    </a>{" "}
                                    <span className="text-muted-foreground">
                                      · {o.by ?? "—"}, {when(o.d.uploadedAt)} · replaced {o.d.replacedAt ? when(o.d.replacedAt) : ""}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              )}
              <form action={uploadDocumentAction} className="-mx-5 mt-4 -mb-5 grid gap-3 rounded-b-xl border-t border-border bg-muted/40 px-5 py-4 sm:grid-cols-[10rem_1fr_auto_auto] sm:items-end">
                <input type="hidden" name="employeeId" value={emp.id} />
                <Field label="Type">
                  <select name="typeId" className="input">
                    {docTypes.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Title">
                  <input name="title" maxLength={100} placeholder="e.g. Aadhaar card (front and back)" className="input" />
                </Field>
                <Field label="File (PDF, JPG, PNG, up to 5 MB)">
                  <input type="file" name="file" required accept=".pdf,.jpg,.jpeg,.png" className="text-sm" />
                </Field>
                <button className="btn-primary">
                  <Upload aria-hidden className="size-4" />
                  Upload
                </button>
              </form>
            </Card>
          ) : null}
        </div>

        <div className="space-y-5">
          {f.managers ? (
            <Card title="Reporting line" icon={Network} subtitle={team.length ? `${team.length} direct report${team.length === 1 ? "" : "s"}` : "No direct reports"}>
              <ol className="space-y-0">
                {[...chain].reverse().map((m) => (
                  <li key={m.id} className="flex flex-col items-start">
                    <Link href={`/employees/${m.id}`} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-muted">
                      <Avatar name={m.name} size={30} />
                      <span className="min-w-0 leading-tight">
                        <span className="block truncate text-[13px] font-semibold">{m.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {m.designation || m.code} · {unitNameOf.get(m.id) ?? ""}
                        </span>
                      </span>
                    </Link>
                    <ChevronDown aria-hidden className="ml-4 size-3.5 text-muted-foreground/60" />
                  </li>
                ))}
                <li className="flex items-center gap-2.5 rounded-lg bg-primary-soft/70 px-2 py-1.5 ring-1 ring-primary/15">
                  <Avatar name={emp.name} size={30} />
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate text-[13px] font-semibold">{emp.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{emp.designation || emp.code}</span>
                  </span>
                </li>
              </ol>
              {chain.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">No reporting manager: their phone requests go to HR. Set one under Details.</p> : null}
              {team.length ? (
                <div className="mt-4 border-t border-border pt-3.5">
                  <div className="mb-2 text-xs font-semibold text-muted-foreground">Team</div>
                  <ul className="flex flex-wrap gap-1.5">
                    {team.map((m) => (
                      <li key={m.id}>
                        <Link href={`/employees/${m.id}`} title={`${m.name} · ${m.designation}`} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pr-2.5 pl-0.5 text-xs font-medium transition hover:border-primary/40 hover:text-primary">
                          <Avatar name={m.name} size={22} />
                          {m.name.split(" ")[0]}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Card>
          ) : null}
          <Card
            title={`${monthLabel(month)} so far`}
            icon={CalendarRange}
            actions={
              <Link className="link text-xs" href={`/employees/${emp.id}/attendance`}>
                In and out by day ›
              </Link>
            }
          >
            <dl className="grid grid-cols-2 gap-2.5">
              {(
                [
                  ["Present", t.present, "text-status-success", "bg-status-success-soft/60"],
                  ["Absent", t.absent, "text-status-danger", "bg-status-danger-soft/60"],
                  ["Leave / CO / OD", `${t.leave} / ${t.comp_off} / ${t.on_duty}`, "text-status-info", "bg-status-info-soft/60"],
                  ["Missing punch", t.missing, t.missing ? "text-status-danger" : "text-foreground", "bg-muted/70"],
                  ...(earnsOt ? [["OT", duration(t.otMin), "text-status-warning", "bg-status-warning-soft/60"]] : []),
                ] as [string, string | number, string, string][]
              ).map(([k, v, c, bg]) => (
                <div key={k} className={`rounded-lg px-3 py-2.5 ${bg}`}>
                  <dt className="text-xs text-muted-foreground">{k}</dt>
                  <dd className={`num mt-0.5 text-lg font-semibold ${c}`}>{v}</dd>
                </div>
              ))}
            </dl>
          </Card>

          {f.payslips ? (
            <Card title="Payslips" icon={Wallet}>
              {!category?.payslips ? (
                <Empty>The {category?.name} category gets no payslips.</Empty>
              ) : slips.length === 0 ? (
                <Empty>No payslips yet. Upload them on the Payslips screen.</Empty>
              ) : (
                <ul className="-my-1 divide-y divide-border text-sm">
                  {slips.map((p) => (
                    <li key={p.id} className="flex items-center justify-between py-2">
                      <span className="flex items-center gap-2 font-medium">
                        <FileText aria-hidden className="size-4 text-muted-foreground" />
                        {monthLabel(p.month)}
                      </span>
                      <a className="link" href={`/api/files/payslip/${p.id}`} target="_blank" rel="noreferrer">
                        View PDF
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ) : null}

          {f["employee-app"] ? (
            hasUsableMobile(emp.mobile) ? (
              <p className="flex items-start gap-2 rounded-xl border border-border bg-card px-3.5 py-3 text-xs text-muted-foreground shadow-card">
                <Smartphone aria-hidden className="mt-px size-3.5 shrink-0" />
                <span>
                  Signs in on the phone with a code sent to <span className="font-semibold text-foreground">{maskMobile(emp.mobile)}</span>
                </span>
              </p>
            ) : (
              <p className="flex items-start gap-2 rounded-xl bg-status-warning-soft px-3.5 py-3 text-xs font-medium text-status-warning">
                <Smartphone aria-hidden className="mt-px size-3.5 shrink-0" />
                <span>No mobile on record: add one so they can sign in on the phone.</span>
              </p>
            )
          ) : null}

          <Card title="History" icon={History} subtitle="Last 15 changes">
            {history.length === 0 ? (
              <Empty>No changes yet.</Empty>
            ) : (
              <ol className="relative ml-1.5 space-y-3.5 border-l border-border pl-4 text-xs">
                {history.map((h) => (
                  <li key={h.id} className="relative">
                    <span className="absolute top-1 -left-[21px] size-2.5 rounded-full border-2 border-card bg-primary/70 ring-1 ring-primary/30" />
                    <div>
                      <span className="font-semibold text-foreground">{h.actorName}</span> · {h.action.replace(".", " ")}
                      {h.date ? ` · ${h.date}` : ""}
                    </div>
                    <div className="text-muted-foreground">{when(h.at)}</div>
                    {h.reason ? <div className="mt-1 rounded-md bg-muted/70 px-2 py-1 text-muted-foreground">“{h.reason}”</div> : null}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
