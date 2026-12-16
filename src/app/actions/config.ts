"use server";

import { db } from "@/db";
import { runAndRedirect } from "@/lib/flash";
import { deleteCategory, saveCategory, saveDevice, saveDocumentType, saveLeaveType, saveRules, setLeaveOpening } from "@/lib/ops-config";
import { requireHr } from "@/lib/session";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const optId = (fd: FormData, k: string) => str(fd, k) || null;
const on = (fd: FormData, k: string) => fd.get(k) === "on";
const num = (fd: FormData, k: string) => {
  const s = str(fd, k);
  return s === "" ? Number.NaN : Number(s);
};

export async function saveCategoryAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/settings/categories", "Category saved.", () =>
    saveCategory(db, ctx, optId(fd, "id"), {
      code: str(fd, "code"),
      name: str(fd, "name"),
      earnsOt: on(fd, "earnsOt"),
      payslips: on(fd, "payslips"),
      documents: on(fd, "documents"),
      leave: on(fd, "leave"),
    }),
  );
}

export async function deleteCategoryAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/settings/categories", "Category removed.", () => deleteCategory(db, ctx, str(fd, "id")));
}

export async function saveLeaveTypeAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/settings/leave", "Leave type saved.", () =>
    saveLeaveType(db, ctx, optId(fd, "id"), {
      code: str(fd, "code"),
      name: str(fd, "name"),
      paid: on(fd, "paid"),
      daysPerYear: num(fd, "daysPerYear"),
      accrual: str(fd, "accrual"),
      carryForwardMax: num(fd, "carryForwardMax"),
      categoryIds: fd.getAll("categoryIds").map(String),
      active: on(fd, "active"),
    }),
  );
}

export async function setLeaveOpeningAction(fd: FormData) {
  const ctx = await requireHr();
  const employeeId = str(fd, "employeeId");
  await runAndRedirect(`/employees/${employeeId}`, "Opening balance saved.", () =>
    setLeaveOpening(db, ctx, { employeeId, leaveTypeId: str(fd, "leaveTypeId"), year: num(fd, "year"), days: num(fd, "days"), reason: str(fd, "reason") }),
  );
}

export async function saveDocumentTypeAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/settings/documents", "Document type saved.", () =>
    saveDocumentType(db, ctx, optId(fd, "id"), { name: str(fd, "name"), employeeVisible: on(fd, "employeeVisible"), active: on(fd, "active") }),
  );
}

export async function saveRulesAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/settings/rules", "Rules saved.", () =>
    saveRules(db, ctx, {
      otMinMinutes: num(fd, "otMinMinutes"),
      otStepMinutes: num(fd, "otStepMinutes"),
      leaveYearStartMonth: num(fd, "leaveYearStartMonth"),
      regularisePerWeek: num(fd, "regularisePerWeek"),
      punchFixPerWeek: num(fd, "punchFixPerWeek"),
      graceMin: num(fd, "graceMin"),
    }),
  );
}


export async function saveDeviceAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect("/settings/devices", "Device saved.", () =>
    saveDevice(db, ctx, optId(fd, "id"), { serial: str(fd, "serial"), name: str(fd, "name"), unitId: str(fd, "unitId"), active: on(fd, "active") }),
  );
}
