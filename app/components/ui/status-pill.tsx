import { cn } from "@/lib/utils";

/**
 * The panel's single way to state a status: one pill, and when the
 * status is "this is working" the brand dot sits inside it. Before this, a live
 * project carried both a dot beside its name and a dot inside the badge, which
 * said the same thing twice; states that need no dot (not published yet, waiting
 * for DNS) stay neutral so the panel keeps one accent colour.
 */
export function StatusPill({
  live = false,
  className,
  children,
}: {
  live?: boolean;
  className?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground",
        className,
      )}
    >
      {live && <span aria-hidden className="size-1.5 rounded-full bg-brand" />}
      {children}
    </span>
  );
}
