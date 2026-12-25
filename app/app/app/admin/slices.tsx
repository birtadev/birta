import { Trans } from "@lingui/react/macro";
import Link from "next/link";

import { ADMIN_PATH } from "@/lib/admin/paths";
import { PEOPLE_SLICES, type PeopleSlice } from "@/lib/admin/people";
import { cn } from "@/lib/utils";

import { listHref } from "./list-controls";

/** A slice's name on its button. */
function SliceName({ slice }: { slice: PeopleSlice }): React.JSX.Element {
  switch (slice) {
    case "all":
      return <Trans context="people slice">All</Trans>;
    case "banned":
      return <Trans context="people slice">Banned</Trans>;
  }
}

/**
 * The slices over the People list with their counts under the current text.
 * Exactly one is chosen; choosing one opens its first page as a new history entry.
 */
export function PeopleSlices({
  query,
  current,
  counts,
}: {
  query: string;
  current: PeopleSlice;
  counts: Record<PeopleSlice, number>;
}): React.JSX.Element {
  return (
    <nav className="flex flex-wrap gap-1.5">
      {PEOPLE_SLICES.map((slice) => {
        const chosen = slice === current;
        return (
          <Link
            key={slice}
            href={listHref(ADMIN_PATH, { q: query, slice, page: 1 })}
            aria-current={chosen ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors",
              chosen ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:bg-muted",
            )}
          >
            <SliceName slice={slice} />
            <span className={cn("tabular-nums", chosen ? "opacity-70" : "opacity-60")}>{counts[slice]}</span>
          </Link>
        );
      })}
    </nav>
  );
}
