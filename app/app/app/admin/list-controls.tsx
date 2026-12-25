import { Trans } from "@lingui/react/macro";
import Link from "next/link";

import { listQuery } from "@/lib/admin/display";

/** Where the list parameters live in a list address: the text, the slice and the page. */
export interface ListState {
  q: string;
  slice?: string;
  page: number;
}

/** The address of a list in a given state; defaults are left out of it. */
export function listHref(action: string, state: ListState): string {
  const search = listQuery(state);
  return search === "" ? action : `${action}?${search}`;
}

/** Previous / next links over a list paged by number; each step is a new history entry. */
export function Pager({
  action,
  state,
  pages,
}: {
  action: string;
  state: ListState;
  pages: number;
}): React.JSX.Element | null {
  if (pages <= 1) return null;
  const { page } = state;
  return (
    <nav className="flex items-center gap-3 text-sm">
      {page > 1 ? (
        <Link href={listHref(action, { ...state, page: page - 1 })} className="underline underline-offset-4">
          <Trans>Previous</Trans>
        </Link>
      ) : null}
      <span className="text-muted-foreground tabular-nums">
        {page} / {pages}
      </span>
      {page < pages ? (
        <Link href={listHref(action, { ...state, page: page + 1 })} className="underline underline-offset-4">
          <Trans>Next</Trans>
        </Link>
      ) : null}
    </nav>
  );
}

/** "<first>–<last> of <total>" over a non-empty list. */
export function RangeLine({ page, size, total }: { page: number; size: number; total: number }): React.JSX.Element | null {
  if (total === 0) return null;
  const first = (page - 1) * size + 1;
  const last = Math.min(page * size, total);
  return (
    <p className="text-sm text-muted-foreground tabular-nums">
      <Trans>
        {first}–{last} of {total}
      </Trans>
    </p>
  );
}

/** The range line and the pager under one row, as they stand above and below a list. */
export function ListFooter({
  action,
  state,
  size,
  total,
}: {
  action: string;
  state: ListState;
  size: number;
  total: number;
}): React.JSX.Element | null {
  if (total === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <RangeLine page={state.page} size={size} total={total} />
      <Pager action={action} state={state} pages={Math.ceil(total / size)} />
    </div>
  );
}

/** The page number from the query string; anything but a positive whole number reads as the first. */
export function pageParam(value: string | string[] | undefined): number {
  const n = typeof value === "string" ? Number(value) : 1;
  return Number.isInteger(n) && n > 0 ? n : 1;
}

/** The search text from the query string. */
export function queryParam(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

/** The line in place of a list the product could not read. */
export function LoadError(): React.JSX.Element {
  return (
    <p className="text-sm text-destructive">
      <Trans>Could not load this. Refresh the page to try again.</Trans>
    </p>
  );
}
