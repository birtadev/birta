// Positions in the admin console's lists, and the way back to them.
// Pure, so they are tested apart from any page.

import { ADMIN_PATH } from "@/lib/admin/paths";

/** The page shown for a request: never below 1, never past the last page of the result. */
export function clampPage(page: number, total: number, size: number): number {
  const last = Math.max(1, Math.ceil(total / size));
  return Math.min(Math.max(page, 1), last);
}

/** The list parameters a record link carries back: the text, the slice and the page only. */
export function listQuery(params: { q?: string; slice?: string; page?: number }): string {
  const out = new URLSearchParams();
  if (params.q) out.set("q", params.q);
  if (params.slice && params.slice !== "all") out.set("slice", params.slice);
  if (params.page !== undefined && params.page > 1) out.set("page", String(params.page));
  return out.toString();
}

/**
 * The People list a record's breadcrumb returns to. The carried value is
 * untrusted address text, so only the three list parameters are taken from it and the
 * path is always the list's own.
 */
export function listBackPath(back: string | string[] | undefined): string {
  const raw = Array.isArray(back) ? back[0] : back;
  if (raw === undefined || raw === "") return ADMIN_PATH;
  const parsed = new URLSearchParams(raw);
  const page = Number(parsed.get("page"));
  const query = listQuery({
    q: parsed.get("q") ?? undefined,
    slice: parsed.get("slice") ?? undefined,
    page: Number.isInteger(page) ? page : undefined,
  });
  return query === "" ? ADMIN_PATH : `${ADMIN_PATH}?${query}`;
}
