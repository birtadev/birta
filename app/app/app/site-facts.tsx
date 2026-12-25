"use client";

// What the dashboard knows about one site, and the figures both of its views draw
// from it. The table and the card grid share this file so a site's
// visitor curve, its trend and its last publish cannot drift between the two shapes
// of the same list.

import { Trans, useLingui } from "@lingui/react/macro";


import type { ProjectSeries } from "@/lib/analytics/response";
import { bucketSeries } from "@/lib/analytics/series";
import type { SparkBox } from "@/lib/analytics/spark-path";
import { sparkPath } from "@/lib/analytics/spark-path";
import { formatDayUtc } from "@/lib/format";
import type { OverviewProject } from "@/lib/projects/overview";
import { cn } from "@/lib/utils";

// Below this many visitors in the comparison window a percentage says more about
// the small baseline than about the site: two visits growing to nine is "+350%".
// Under the floor the figure is dropped rather than shown as a huge number.
const TREND_MIN_BASELINE = 20;

/** Percentage change against the previous window, or null when the baseline is too thin. */
function trend(total: number, prevTotal: number): number | null {
  if (prevTotal < TREND_MIN_BASELINE) return null;
  return Math.round(((total - prevTotal) / prevTotal) * 100);
}

/**
 * The trend figure. A fall is deliberately neutral rather than red: fewer
 * visitors than last month is information, not a failure the owner must fix.
 */
export function Trend({ series }: { series: ProjectSeries | undefined }): React.JSX.Element | null {
  const value = series ? trend(series.total, series.prevTotal) : null;
  if (value === null) return null;
  return (
    <span
      className={cn("text-xs tabular-nums", value >= 0 ? "text-brand" : "text-muted-foreground")}
    >
      {/* `>= 0`: a period that held level is not a fall, so it reads like growth
          rather than like a decline. Rounding a hair of a percent down gives -0,
          which lands here too and prints as a plain 0 — the same "+0%" a flat
          period gets, which is what the card grid showed before it moved here. */}
      {value >= 0 ? "+" : ""}
      {value}%
    </span>
  );
}

/**
 * What the address serves right now: the version and the day it went out, or nothing
 * when the site has never published. A publish from before version numbers existed
 * still says its day — it just has no number to give. Neither a refused attempt nor
 * merely the newest publish: the server sends what the address points at, so a
 * rollback is reported here as the visitor experiences it.
 */
export function LiveVersion({
  project,
}: {
  project: OverviewProject;
}): React.JSX.Element | null {
  if (!project.isLive || project.liveVersionAt === null) return null;
  const day = formatDayUtc(project.liveVersionAt);
  if (project.liveVersion === null) return <>{day}</>;
  // The number in mono, like the version history's own rows and the status band
  // above the list: a version is an identifier, and it reads as one everywhere it
  // appears.
  return (
    <Trans>
      <span className="font-mono">v{project.liveVersion}</span> · {day}
    </Trans>
  );
}

/** The room a curve is given: its user-space box and the size it stretches to. */
export interface SparkVariant {
  box: SparkBox;
  className: string;
}

/** The card's curve: the full width of the card, tall enough to read as a chart. */
export const CARD_SPARK: SparkVariant = {
  box: { width: 300, height: 44, pad: 2 },
  className: "h-11 w-full",
};

/** The table's curve: one column wide, the height of the row it sits in. */
export const ROW_SPARK: SparkVariant = {
  box: { width: 120, height: 24, pad: 2 },
  className: "h-6 w-24",
};

/**
 * A visitor sparkline, or a hairline when the window holds no visits.
 *
 * Hand-drawn rather than a recharts instance per site: one path needs no axes, no
 * tooltip and no chart runtime, and a list of sites would otherwise mount a full
 * chart each. The series is bucketed and smoothed here, with the same monotone
 * curve the project chart uses, so a site's line keeps its shape in the table, on
 * its card and one click deeper.
 */
export function VisitorSpark({
  series,
  project,
  periodLabel,
  variant,
}: {
  series: ProjectSeries | undefined;
  project: OverviewProject;
  periodLabel: string;
  variant: SparkVariant;
}): React.JSX.Element {
  const { t } = useLingui();

  if (series === undefined || series.total === 0) {
    // A hairline says "nothing here" without pretending a flat zero line is a
    // measurement.
    return (
      <span className={cn("flex items-end", variant.className)}>
        <span aria-hidden className="h-px w-full bg-border" />
      </span>
    );
  }

  const values = bucketSeries(series.points).map((b) => b.visitors);
  const { line, area } = sparkPath(values, variant.box);
  // Built here rather than passed in: written out at both call sites, an edit to one
  // of them would silently split the message into two catalog entries, one of them
  // untranslated. Below the hairline case, which has no name to give.
  const label = t`Visitor trend of ${project.name}, ${periodLabel}`;

  return (
    <svg
      viewBox={`0 0 ${variant.box.width} ${variant.box.height}`}
      // The box stretches to its slot, so the stroke has to opt out of scaling or
      // it renders thinner horizontally than vertically.
      preserveAspectRatio="none"
      className={variant.className}
      role="img"
      aria-label={label}
    >
      <path d={area} fill="var(--chart-soft)" />
      <path
        d={line}
        fill="none"
        stroke="var(--chart)"
        strokeWidth={2}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
