// File storage for documents and payslips. Local disk now (STORAGE_DIR, a Docker volume);
// on AWS the same three calls go to a private, encrypted S3 bucket.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { UserError } from "./scope";

const ROOT = resolve(process.env.STORAGE_DIR ?? "./storage");

export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** What may be uploaded: checked by the file's first bytes, not by its name. */
const KINDS = [
  { mime: "application/pdf", ext: "pdf", magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { mime: "image/jpeg", ext: "jpg", magic: [0xff, 0xd8, 0xff] },
  { mime: "image/png", ext: "png", magic: [0x89, 0x50, 0x4e, 0x47] },
] as const;

export function sniff(bytes: Uint8Array): { mime: string; ext: string } | null {
  for (const k of KINDS) if (k.magic.every((b, i) => bytes[i] === b)) return { mime: k.mime, ext: k.ext };
  return null;
}

export function checkUpload(bytes: Uint8Array, opts: { pdfOnly?: boolean } = {}): { mime: string; ext: string } {
  if (bytes.byteLength === 0) throw new UserError("The file is empty.");
  if (bytes.byteLength > MAX_FILE_BYTES) throw new UserError("The file is bigger than 5 MB.");
  const kind = sniff(bytes);
  if (!kind || (opts.pdfOnly && kind.mime !== "application/pdf")) throw new UserError(opts.pdfOnly ? "Only PDF files." : "Only PDF, JPG or PNG files.");
  return kind;
}

function pathOf(key: string): string {
  if (!/^[0-9a-f-]{36}\/(doc|payslip)\/[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(key)) throw new Error("bad storage key");
  return join(ROOT, key);
}

export async function saveFile(tenantId: string, kind: "doc" | "payslip", ext: string, bytes: Uint8Array): Promise<string> {
  const key = `${tenantId}/${kind}/${randomUUID()}.${ext}`;
  const p = pathOf(key);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, bytes, { flag: "wx" });
  return key;
}

export async function readStored(key: string): Promise<Buffer> {
  return readFile(pathOf(key));
}

/** A file name safe for a Content-Disposition header. */
export function safeName(name: string): string {
  return name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
}
