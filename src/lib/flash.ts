// Server actions finish with a redirect that carries a short message (?ok= or ?err=).
import { redirect } from "next/navigation";
import { UserError } from "./scope";

export function withMessage(path: string, kind: "ok" | "err", message: string): string {
  const url = new URL(path, "http://x");
  url.searchParams.delete("ok");
  url.searchParams.delete("err");
  url.searchParams.set(kind, message);
  return url.pathname + url.search;
}

/** Run a write; redirect back with its message. Only UserErrors are shown; anything else is a real error. */
export async function runAndRedirect(back: string, okMessage: string, fn: () => Promise<unknown>): Promise<never> {
  let err: string | null = null;
  let ok = okMessage;
  try {
    const r = await fn();
    if (typeof r === "string" && r) ok = r;
  } catch (e) {
    if (e instanceof UserError) err = e.message;
    else throw e;
  }
  redirect(withMessage(back, err ? "err" : "ok", err ?? ok));
}

/** A safe "back" path from a form field: same-site paths only. */
export function backPath(v: FormDataEntryValue | null, fallback = "/"): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") ? s : fallback;
}
