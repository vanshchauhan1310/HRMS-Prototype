/**
 * The tenant comes from the host name:
 *   <slug>.localhost[:port]      (local)
 *   <slug>.hrms.<domain>         (later, on AWS)
 * Anything else falls back to DEFAULT_TENANT.
 */
/**
 * The platform console (ROQIT staff) answers only on a host that isn't a tenant's:
 * admin.localhost, admin.hrms.<domain>, or a bare address such as 127.0.0.1 / localhost.
 */
export function isPlatformHost(host: string | null | undefined): boolean {
  const name = (host ?? "").split(":")[0].toLowerCase();
  if (name === "admin.localhost" || /^admin\.hrms\.[a-z0-9.-]+$/.test(name)) return true;
  return !/^[a-z0-9-]+\.localhost$/.test(name) && !/^[a-z0-9-]+\.hrms\.[a-z0-9.-]+$/.test(name);
}

export function tenantSlugFromHost(host: string | null | undefined, fallback: string): string {
  const name = (host ?? "").split(":")[0].toLowerCase();
  const local = /^([a-z0-9-]+)\.localhost$/.exec(name);
  if (local) return local[1];
  const hosted = /^([a-z0-9-]+)\.hrms\.[a-z0-9.-]+$/.exec(name);
  if (hosted) return hosted[1];
  return fallback;
}

/**
 * The host the browser asked for. Next.js renders a server action's redirect target through an internal
 * fetch to its own origin (localhost), which keeps the browser's host only in x-forwarded-host.
 * A proxy in front (AWS) sets x-forwarded-host too. A forged value can't open another tenant's data:
 * every session cookie names its tenant.
 */
export function requestHost(h: { get(name: string): string | null }): string {
  return (h.get("x-forwarded-host") ?? "").split(",")[0].trim() || h.get("host") || "";
}
