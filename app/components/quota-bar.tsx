import { Meter } from "@base-ui/react/meter";

import { fillLevel, fillPercent } from "@/lib/limits/storage";
import { cn } from "@/lib/utils";

/**
 * How full one counted limit is: a bar and the numbers that go with it. Used for a
 * project's space and for the projects an account holds — the question is the same in
 * both, and so is the answer's shape.
 *
 * Three colours, one meaning each: green is nothing to think about, amber is worth
 * knowing before the next thing you do, red is what may stop it. Where those lines fall
 * is the app's own judgement (lib/limits/storage).
 *
 * `caption` is the numbers, in whatever units this limit is counted in. `label` names
 * the limit: on its own (`showLabel`) it sits above the bar with the numbers across
 * from it, which is what a list of several limits needs; without it the label is only
 * read out, because the block around the bar already names the limit in a heading.
 * Omitting `caption` leaves the bar alone — for a band fact, where the
 * figure is the fact's own value and printing it again under the bar would say it
 * twice in one cell.
 */
export function QuotaBar({
  used,
  allowance,
  label,
  caption,
  showLabel,
  className,
}: {
  used: number;
  allowance: number;
  label: React.ReactNode;
  caption?: React.ReactNode;
  showLabel?: boolean;
  className?: string;
}): React.JSX.Element {
  const level = fillLevel(used, allowance);

  return (
    <Meter.Root value={fillPercent(used, allowance)} className={cn("flex flex-col gap-2", className)}>
      {showLabel === true ? (
        // Name and numbers on one line, the bar under both: the numbers are the answer
        // to the name, so they belong next to it rather than under the bar.
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <Meter.Label className="text-sm">{label}</Meter.Label>
          <p className="text-sm text-muted-foreground tabular-nums">{caption}</p>
        </div>
      ) : (
        <Meter.Label className="sr-only">{label}</Meter.Label>
      )}
      <Meter.Track className="h-2 w-full overflow-hidden rounded-full bg-foreground/10">
        <Meter.Indicator
          className={cn(
            "h-full rounded-full transition-[width] duration-300 ease-out-quint",
            level === "critical"
              ? "bg-destructive"
              : level === "warn"
                ? "bg-amber-500"
                : "bg-brand dark:bg-brand-bright",
          )}
        />
      </Meter.Track>
      {showLabel !== true && caption !== undefined && (
        <p className="text-sm text-muted-foreground">{caption}</p>
      )}
    </Meter.Root>
  );
}
