"use server";

import { redirect } from "next/navigation";
import { db } from "@/db";
import { runAndRedirect, withMessage } from "@/lib/flash";
import { payslipSummary, removeDocument, replaceDocument, uploadDocument, uploadPayslips, type PayslipUploadResult, type UploadFile } from "@/lib/ops-files";
import { UserError } from "@/lib/scope";
import { requireHr } from "@/lib/session";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

async function oneFile(fd: FormData, k = "file"): Promise<UploadFile> {
  const f = fd.get(k);
  if (!(f instanceof File) || f.size === 0) throw new UserError("Choose a file.");
  return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
}

export async function uploadDocumentAction(fd: FormData) {
  const ctx = await requireHr();
  const employeeId = str(fd, "employeeId");
  // The new id is not a message: drop it so the flash says "Document uploaded."
  await runAndRedirect(`/employees/${employeeId}`, "Document uploaded.", async () => {
    await uploadDocument(db, ctx, { employeeId, typeId: str(fd, "typeId"), title: str(fd, "title"), file: await oneFile(fd) });
  });
}

export async function replaceDocumentAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect(`/employees/${str(fd, "employeeId")}`, "New version uploaded. The old one is kept in the history.", async () => {
    await replaceDocument(db, ctx, { documentId: str(fd, "documentId"), file: await oneFile(fd), note: str(fd, "note") });
  });
}

export async function removeDocumentAction(fd: FormData) {
  const ctx = await requireHr();
  await runAndRedirect(`/employees/${str(fd, "employeeId")}`, "Document removed.", () => removeDocument(db, ctx, { documentId: str(fd, "documentId"), reason: str(fd, "reason") }));
}

export async function uploadPayslipsAction(fd: FormData) {
  const ctx = await requireHr();
  const month = str(fd, "month");
  const back = `/payslips?month=${encodeURIComponent(month)}`;
  let r: PayslipUploadResult;
  try {
    const files: UploadFile[] = [];
    for (const f of fd.getAll("files")) if (f instanceof File && f.size > 0) files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    r = await uploadPayslips(db, ctx, { month, files });
  } catch (e) {
    if (e instanceof UserError) redirect(withMessage(back, "err", e.message));
    throw e;
  }
  const problems = r.problems;
  const someSaved = r.added + r.replaced > 0;
  // The problems ride along in ?p= so the page can list them.
  const url = new URL(withMessage(back, someSaved || !problems.length ? "ok" : "err", payslipSummary(r, month)), "http://x");
  if (problems.length) url.searchParams.set("p", problems.slice(0, 12).join("\n") + (problems.length > 12 ? `\n…and ${problems.length - 12} more` : ""));
  redirect(url.pathname + url.search);
}
