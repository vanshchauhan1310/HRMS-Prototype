"use server";

import { redirect } from "next/navigation";
import { db } from "@/db";
import { backPath, withMessage } from "@/lib/flash";
import { phonePunch, type PhonePunchResult } from "@/lib/phone";
import { cancelRequest, decideRequest, REQUEST_KINDS, submitRequest, type RequestKind } from "@/lib/requests";
import { ENTRY_LABEL } from "@/lib/rules";
import { UserError } from "@/lib/scope";
import { getEmployee, requireEmployee } from "@/lib/session";

export async function phonePunchAction(pos: { lat: number; lng: number; accuracy: number }): Promise<PhonePunchResult> {
  const ctx = await getEmployee();
  if (!ctx) return { ok: false, message: "Please sign in again." };
  if (!ctx.can.checkin) return { ok: false, message: "Phone check-in is not on for you. Your attendance comes from the face device." };
  return phonePunch(db, ctx.employee, { lat: Number(pos.lat), lng: Number(pos.lng), accuracy: Number(pos.accuracy) }, new Date(), "phone");
}

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

async function run(okPath: string, errPath: string, fn: () => Promise<string>): Promise<never> {
  let msg = "";
  let err = "";
  try {
    msg = await fn();
  } catch (e) {
    if (e instanceof UserError) err = e.message;
    else throw e;
  }
  redirect(err ? withMessage(errPath, "err", err) : withMessage(okPath, "ok", msg));
}

/** Leave, comp-off, comp-off claim, on-duty, regularisation or a missed-punch fix: one form, one action. */
export async function submitRequestAction(fd: FormData) {
  const ctx = await requireEmployee();
  const kind = str(fd, "kind") as RequestKind;
  const safeKind = REQUEST_KINDS.includes(kind) ? kind : "leave";
  const date = str(fd, "from");
  await run("/m/requests", `/m/requests/new?type=${safeKind}${date ? `&d=${date}` : ""}`, async () => {
    const r = await submitRequest(db, ctx.employee, {
      kind,
      from: date,
      to: str(fd, "to") || undefined,
      note: str(fd, "note"),
      leaveTypeId: str(fd, "leaveTypeId") || undefined,
      time: str(fd, "time") || undefined,
      today: ctx.today,
    });
    const days = kind === "leave" || kind === "comp_off" || kind === "on_duty" ? ` for ${r.days} day${r.days === 1 ? "" : "s"}` : "";
    return `${ENTRY_LABEL[kind]} request${days} sent to ${r.approver}.`;
  });
}

export async function cancelRequestAction(fd: FormData) {
  const ctx = await requireEmployee();
  await run("/m/requests", "/m/requests", async () => {
    const type = await cancelRequest(db, ctx.employee, str(fd, "entryId"));
    return `${ENTRY_LABEL[type]} request cancelled.`;
  });
}

/** A reporting manager approves or rejects a request from their team, on the phone. */
export async function decideTeamRequestAction(fd: FormData) {
  const ctx = await requireEmployee();
  const approve = str(fd, "decision") === "approve";
  const back = backPath(fd.get("back"), "/m/team");
  await run(back, back, async () => {
    if (!ctx.can.managers) throw new UserError("Reporting managers are not on for your company.");
    const e = await decideRequest(db, { kind: "manager", manager: ctx.employee, today: ctx.today }, { entryId: str(fd, "entryId"), approve, note: str(fd, "note") });
    return `${ENTRY_LABEL[e.type]} ${approve ? "approved" : "rejected"}.`;
  });
}
