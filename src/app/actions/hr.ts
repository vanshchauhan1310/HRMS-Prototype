"use server";

import { redirect } from "next/navigation";
import { db } from "@/db";
import { parseEmployeeSheet } from "@/lib/excel";
import { backPath, runAndRedirect, withMessage } from "@/lib/flash";
import { lockMonth, reopenMonth, verifyMonth } from "@/lib/months";
import { addEntry, addManualPunch, applyLeaveFor, deleteEntry, voidPunch } from "@/lib/ops-attendance";
import { decideRequest, requestDates } from "@/lib/requests";
import { ENTRY_LABEL } from "@/lib/rules";
import { importEmployees, saveEmployee } from "@/lib/ops-employees";
import { addHoliday, deleteHoliday, saveShift, saveUnit, saveUser } from "@/lib/ops-settings";
import { assertAdmin, assertUnit, UserError } from "@/lib/scope";
import { requireHr } from "@/lib/session";
import { isDate, isMonth, parseHhmm } from "@/lib/time";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const optId = (fd: FormData, k: string) => str(fd, k) || null;
const num = (fd: FormData, k: string) => {
  const s = str(fd, k);
  return s === "" ? null : Number(s);
};

// ── Attendance fixes ─────────────────────────────────────────────

export async function addPunchAction(fd: FormData) {
  const ctx = await requireHr();
  const back = backPath(fd.get("back"));
  await runAndRedirect(back, "Punch added.", async () => {
    const date = str(fd, "date");
    const minutes = parseHhmm(str(fd, "time"));
    if (!isDate(date) || minutes === null) throw new UserError("Enter the time as HH:MM.");
    await addManualPunch(db, ctx, { employeeId: str(fd, "employeeId"), date, minutes, reason: str(fd, "reason") });
  });
}

export async function voidPunchAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect(backPath(fd.get("back")), "Punch removed.", () => voidPunch(db, ctx, { punchId: str(fd, "punchId"), reason: str(fd, "reason") }));
}

export async function addEntryAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect(backPath(fd.get("back")), "Entry saved.", async () => {
    // "leave:<leave type id>" when leave types are on, else "leave", "comp_off" or "on_duty"
    const [type, leaveTypeId] = str(fd, "type").split(":");
    const from = str(fd, "from");
    const to = str(fd, "to") || from;
    if (type !== "leave" && type !== "comp_off" && type !== "on_duty") throw new UserError("Choose Leave, Comp-Off or On-Duty.");
    if (!isDate(from) || !isDate(to)) throw new UserError("Pick the dates.");
    await addEntry(db, ctx, { employeeId: str(fd, "employeeId"), type, leaveTypeId: leaveTypeId || null, from, to, note: str(fd, "note") });
  });
}

/** HR decides any request in its units, also one still waiting for the employee's manager. */
export async function decideRequestAction(fd: FormData) {
  const ctx = await requireHr();
  const approve = str(fd, "decision") === "approve";
  await runAndRedirect(backPath(fd.get("back"), "/requests"), approve ? "Approved." : "Rejected.", async () => {
    const e = await decideRequest(db, { kind: "hr", ctx }, { entryId: str(fd, "entryId"), approve, note: str(fd, "note") });
    return `${ENTRY_LABEL[e.type]} ${approve ? "approved" : "rejected"}.`;
  });
}

/** HR applies leave for an employee in its units (REQ-011): approved at once. From the employee page or the inbox. */
export async function applyLeaveAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect(backPath(fd.get("back"), "/requests"), "Leave added.", async () => {
    const from = str(fd, "from");
    const r = await applyLeaveFor(db, ctx, {
      employeeId: str(fd, "employeeId"),
      leaveTypeId: optId(fd, "leaveTypeId"),
      from,
      to: str(fd, "to") || from,
      note: str(fd, "note"),
    });
    return `Leave added for ${r.name}: ${requestDates({ fromDate: r.from, toDate: r.to })}, ${r.days} day${r.days === 1 ? "" : "s"}.`;
  });
}

export async function deleteEntryAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect(backPath(fd.get("back")), "Entry removed.", () => deleteEntry(db, ctx, { entryId: str(fd, "entryId"), reason: str(fd, "reason") }));
}

// ── Month: verify, lock, reopen ──────────────────────────────────

function monthArgs(fd: FormData) {
  const unitId = str(fd, "unitId");
  const month = str(fd, "month");
  if (!isMonth(month)) throw new UserError("Pick a month.");
  return { unitId, month };
}

export async function verifyMonthAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect(backPath(fd.get("back")), "Month verified. An HR Admin can lock it now.", async () => {
    const { unitId, month } = monthArgs(fd);
    assertUnit(ctx.allowed, unitId);
    await verifyMonth(db, { tenantId: ctx.tenantId, unitId, month, actor: ctx.actor, today: ctx.today });
  });
}

export async function lockMonthAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect(backPath(fd.get("back")), "Month locked.", async () => {
    assertAdmin(ctx.user);
    const { unitId, month } = monthArgs(fd);
    assertUnit(ctx.allowed, unitId);
    const n = await lockMonth(db, { tenantId: ctx.tenantId, unitId, month, actor: ctx.actor, today: ctx.today });
    return `Month locked (${n} employee-days frozen).`;
  });
}

export async function reopenMonthAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect(backPath(fd.get("back")), "Month reopened. Changes are allowed again.", async () => {
    assertAdmin(ctx.user);
    const { unitId, month } = monthArgs(fd);
    assertUnit(ctx.allowed, unitId);
    await reopenMonth(db, { tenantId: ctx.tenantId, unitId, month, actor: ctx.actor, today: ctx.today, reason: str(fd, "reason") });
  });
}

// ── Employees ────────────────────────────────────────────────────

export async function saveEmployeeAction(fd: FormData) {
  const ctx = await requireHr();
  const id = optId(fd, "id");
  let savedId: string | null = null;
  let err: string | null = null;
  try {
    savedId = await saveEmployee(db, ctx, id, {
      code: str(fd, "code"),
      name: str(fd, "name"),
      department: str(fd, "department"),
      designation: str(fd, "designation"),
      unitId: str(fd, "unitId"),
      shiftId: optId(fd, "shiftId"),
      mobile: str(fd, "mobile"),
      categoryId: str(fd, "categoryId"),
      joiningDate: optId(fd, "joiningDate"),
      active: fd.get("active") === "on",
      phoneCheckin: fd.get("phoneCheckin") === "on",
      // Only when the form has the field (managers switch on); otherwise the manager stays as it is.
      ...(fd.has("managerId") && ctx.features.managers ? { managerId: optId(fd, "managerId") } : {}),
    });
  } catch (e) {
    if (e instanceof UserError) err = e.message;
    else throw e;
  }
  if (err) redirect(withMessage(id ? `/employees/${id}` : "/employees/new", "err", err));
  redirect(withMessage(`/employees/${savedId}`, "ok", id ? "Saved." : "Employee added."));
}

export async function importEmployeesAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/employees/import", "Imported.", async () => {
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) throw new UserError("Choose an Excel file.");
    const { rows, errors, managers } = await parseEmployeeSheet(await file.arrayBuffer(), ctx.units, ctx.categories);
    if (errors.length) throw new UserError(`Nothing imported. ${errors.slice(0, 6).join(" ")}${errors.length > 6 ? ` …and ${errors.length - 6} more.` : ""}`);
    const r = await importEmployees(db, ctx, rows, ctx.features.managers ? managers : undefined);
    return `Imported ${rows.length} rows: ${r.added} added, ${r.updated} updated.`;
  });
}

// ── Settings (HR Admin) ──────────────────────────────────────────

export async function saveUnitAction(fd: FormData) {
  const ctx = await requireHr();
  // saveUnit returns the unit id; drop it so runAndRedirect shows "Unit saved.", not the id.
  await runAndRedirect("/settings", "Unit saved.", async () => {
    await saveUnit(db, ctx, optId(fd, "id"), {
      code: str(fd, "code"),
      name: str(fd, "name"),
      location: str(fd, "location"),
      kind: str(fd, "kind"),
      lat: num(fd, "lat"),
      lng: num(fd, "lng"),
      radiusM: num(fd, "radiusM") ?? 200,
      weeklyOff: num(fd, "weeklyOff") ?? 0,
    });
  });
}

export async function saveShiftAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/settings", "Shift saved.", () => saveShift(db, ctx, str(fd, "id"), { name: str(fd, "name"), start: str(fd, "start"), end: str(fd, "end") }));
}

export async function addHolidayAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/settings/holidays", "Holiday added.", () => addHoliday(db, ctx, { unitId: optId(fd, "unitId"), date: str(fd, "date"), name: str(fd, "name") }));
}

export async function deleteHolidayAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/settings/holidays", "Holiday removed.", () => deleteHoliday(db, ctx, str(fd, "id")));
}

export async function saveUserAction(fd: FormData) {
  const ctx = await requireHr();
  // saveUser returns the user id; drop it so runAndRedirect shows "User saved.", not the id.
  await runAndRedirect("/settings/users", "User saved.", async () => {
    await saveUser(db, ctx, optId(fd, "id"), {
      email: str(fd, "email"),
      mobile: str(fd, "mobile"),
      name: str(fd, "name"),
      role: str(fd, "role"),
      unitId: optId(fd, "unitId"),
      active: fd.get("active") === "on",
      employeeCode: str(fd, "employeeCode"),
    });
  });
}
