import { Plural } from "@lingui/react/macro";

import { cn } from "@/lib/utils";

/**
 * A count that is waiting for someone: the new leads of a project, on its tab and on
 * its row in the site list.
 *
 * The number alone is enough for a reader who sees where it sits, and useless to one
 * who does not, so it carries what it counts for a screen reader. Nothing renders at
 * zero: an empty badge is a mark that something is wrong with the badge.
 */
export function CountBadge({
  count,
  className,
}: {
  count: number;
  className?: string;
}): React.JSX.Element | null {
  if (count <= 0) return null;
  return (
    <span
      data-slot="count-badge"
      className={cn(
        "shrink-0 rounded-full bg-brand/15 px-1.5 text-xs font-medium tabular-nums text-brand",
        className,
      )}
    >
      {count}
      <span className="sr-only">
        {" "}
        <Plural value={count} one="new lead" other="new leads" />
      </span>
    </span>
  );
}
