export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function readParams(sp: SearchParams): Promise<(k: string) => string | undefined> {
  const p = await sp;
  return (k: string) => {
    const v = p[k];
    return Array.isArray(v) ? v[0] : v;
  };
}

/** Build a query string, dropping empty values. */
export function qs(params: Record<string, string | number | null | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}
