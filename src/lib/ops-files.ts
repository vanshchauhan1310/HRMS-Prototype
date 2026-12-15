// Employee documents (req 4) and payslips (req 11). Files go through storage.ts; every change is audited.
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db";
import { categories, documentTypes, documents, employees, payslips } from "@/db/schema";
import { audit } from "./audit";
import { loadFeatures, type FeatureKey } from "./features";
import { employeeInScope, type HrCtx } from "./hrctx";
import { canSeeUnit, UserError } from "./scope";
import { checkUpload, saveFile } from "./storage";
import { isMonth, monthLabel, monthOf } from "./time";

export interface UploadFile {
  name: string;
  bytes: Uint8Array;
}

async function needFeature(db: Db, tenantId: string, key: FeatureKey) {
  if (!(await loadFeatures(db, tenantId))[key]) throw new UserError("This feature is switched off for your company.");
}

const cleanTitle = (t: string) => t.trim().slice(0, 100);

export async function uploadDocument(db: Db, ctx: HrCtx, input: { employeeId: string; typeId: string; title: string; file: UploadFile }): Promise<string> {
  await needFeature(db, ctx.tenantId, "documents");
  const emp = await employeeInScope(db, ctx, input.employeeId);
  const [type] = await db.select().from(documentTypes).where(and(eq(documentTypes.tenantId, ctx.tenantId), eq(documentTypes.id, input.typeId), eq(documentTypes.active, true)));
  if (!type) throw new UserError("Choose a document type.");
  const kind = checkUpload(input.file.bytes);
  const key = await saveFile(ctx.tenantId, "doc", kind.ext, input.file.bytes);
  return db.transaction(async (tx) => {
    const [d] = await tx
      .insert(documents)
      .values({
        tenantId: ctx.tenantId,
        employeeId: emp.id,
        typeId: type.id,
        title: cleanTitle(input.title) || type.name,
        fileName: input.file.name.slice(0, 200),
        mime: kind.mime,
        sizeBytes: input.file.bytes.byteLength,
        storageKey: key,
        uploadedBy: ctx.user.id,
      })
      .returning({ id: documents.id });
    await audit(tx, ctx.tenantId, ctx.actor, { action: "document.add", entity: "document", entityId: d.id, employeeId: emp.id, details: { type: type.name, file: input.file.name } });
    return d.id;
  });
}

async function currentDocument(db: Db, ctx: HrCtx, documentId: string) {
  const [d] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.tenantId, ctx.tenantId), eq(documents.id, documentId), isNull(documents.replacedAt), isNull(documents.deletedAt)));
  if (!d) throw new UserError("Document not found, or it was already replaced.");
  await employeeInScope(db, ctx, d.employeeId);
  return d;
}

/** A new version. The old file stays, as history. */
export async function replaceDocument(db: Db, ctx: HrCtx, input: { documentId: string; file: UploadFile; note: string }) {
  await needFeature(db, ctx.tenantId, "documents");
  const old = await currentDocument(db, ctx, input.documentId);
  const kind = checkUpload(input.file.bytes);
  const key = await saveFile(ctx.tenantId, "doc", kind.ext, input.file.bytes);
  await db.transaction(async (tx) => {
    const now = new Date();
    const [d] = await tx
      .insert(documents)
      .values({
        tenantId: ctx.tenantId,
        employeeId: old.employeeId,
        typeId: old.typeId,
        title: old.title,
        fileName: input.file.name.slice(0, 200),
        mime: kind.mime,
        sizeBytes: input.file.bytes.byteLength,
        storageKey: key,
        replacesId: old.id,
        uploadedBy: ctx.user.id,
        uploadedAt: now,
      })
      .returning({ id: documents.id });
    await tx.update(documents).set({ replacedAt: now }).where(eq(documents.id, old.id));
    await audit(tx, ctx.tenantId, ctx.actor, {
      action: "document.replace",
      entity: "document",
      entityId: d.id,
      employeeId: old.employeeId,
      details: { title: old.title, file: input.file.name, replaces: old.id },
      reason: input.note.trim() || null,
    });
  });
}

export async function removeDocument(db: Db, ctx: HrCtx, input: { documentId: string; reason: string }) {
  await needFeature(db, ctx.tenantId, "documents");
  const reason = input.reason.trim();
  if (reason.length < 3) throw new UserError("Write why it is removed (at least 3 letters).");
  const d = await currentDocument(db, ctx, input.documentId);
  await db.transaction(async (tx) => {
    await tx.update(documents).set({ deletedAt: new Date(), deleteReason: reason }).where(eq(documents.id, d.id));
    await audit(tx, ctx.tenantId, ctx.actor, { action: "document.remove", entity: "document", entityId: d.id, employeeId: d.employeeId, details: { title: d.title }, reason });
  });
}

export interface PayslipUploadResult {
  added: number;
  replaced: number;
  problems: string[];
}

/**
 * Bulk upload: one PDF per employee, named by Employee ID (AE1001.pdf). Each file is handled on its own,
 * so one bad name doesn't block the rest. An employee in a category without payslips is refused.
 */
export async function uploadPayslips(db: Db, ctx: HrCtx, input: { month: string; files: UploadFile[] }): Promise<PayslipUploadResult> {
  await needFeature(db, ctx.tenantId, "payslips");
  if (!isMonth(input.month) || input.month > monthOf(ctx.today)) throw new UserError("Pick the payslip month (this month or earlier).");
  if (input.files.length === 0) throw new UserError("Choose the payslip PDFs.");
  const codeOf = (name: string) => name.replace(/^.*[\\/]/, "").replace(/\.pdf$/i, "").trim();
  const codes = [...new Set(input.files.map((f) => codeOf(f.name)))];
  const emps = await db
    .select({ e: employees, payslips: categories.payslips, cat: categories.name })
    .from(employees)
    .innerJoin(categories, eq(categories.id, employees.categoryId))
    .where(and(eq(employees.tenantId, ctx.tenantId), inArray(employees.code, codes)));
  const byCode = new Map(emps.map((r) => [r.e.code.toLowerCase(), r]));
  const result: PayslipUploadResult = { added: 0, replaced: 0, problems: [] };
  const seen = new Set<string>();

  for (const f of input.files) {
    const code = codeOf(f.name);
    const r = byCode.get(code.toLowerCase());
    if (!r) {
      result.problems.push(`${f.name}: no employee with ID ${code}.`);
      continue;
    }
    if (!canSeeUnit(ctx.allowed, r.e.unitId)) {
      result.problems.push(`${f.name}: ${r.e.code} is not in your unit.`);
      continue;
    }
    if (!r.payslips) {
      result.problems.push(`${f.name}: ${r.e.code} is in the ${r.cat} category, which gets no payslips.`);
      continue;
    }
    if (seen.has(r.e.id)) {
      result.problems.push(`${f.name}: a second file for ${r.e.code}; the first one was kept.`);
      continue;
    }
    seen.add(r.e.id);
    try {
      checkUpload(f.bytes, { pdfOnly: true });
    } catch (e) {
      result.problems.push(`${f.name}: ${(e as Error).message}`);
      continue;
    }
    const key = await saveFile(ctx.tenantId, "payslip", "pdf", f.bytes);
    await db.transaction(async (tx) => {
      const now = new Date();
      const old = await tx
        .update(payslips)
        .set({ replacedAt: now })
        .where(and(eq(payslips.tenantId, ctx.tenantId), eq(payslips.employeeId, r.e.id), eq(payslips.month, input.month), isNull(payslips.replacedAt)))
        .returning({ id: payslips.id });
      const [p] = await tx
        .insert(payslips)
        .values({ tenantId: ctx.tenantId, employeeId: r.e.id, month: input.month, fileName: f.name.slice(0, 200), sizeBytes: f.bytes.byteLength, storageKey: key, uploadedBy: ctx.user.id, uploadedAt: now })
        .returning({ id: payslips.id });
      await audit(tx, ctx.tenantId, ctx.actor, {
        action: old.length ? "payslip.replace" : "payslip.add",
        entity: "payslip",
        entityId: p.id,
        employeeId: r.e.id,
        details: { month: input.month, file: f.name },
      });
      if (old.length) result.replaced++;
      else result.added++;
    });
  }
  return result;
}

export function payslipSummary(r: PayslipUploadResult, month: string): string {
  const parts = [`${monthLabel(month)}: ${r.added} payslip${r.added === 1 ? "" : "s"} added`];
  if (r.replaced) parts.push(`${r.replaced} replaced`);
  if (r.problems.length) parts.push(`${r.problems.length} not uploaded`);
  return `${parts.join(", ")}.`;
}
