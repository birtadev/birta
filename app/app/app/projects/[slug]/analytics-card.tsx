"use client";

import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Switcher } from "@/components/ui/switcher";
// Type-only: the wire shape lives with the response guards, and an `import type`
// leaves no runtime edge from this client component to the repo behind it.
import type { VisitorPoint } from "@/lib/analytics/response";
import { bucketSeries, type SeriesBucket } from "@/lib/analytics/series";
import { cn } from "@/lib/utils";

// The periods the card offers, in display order; "3m" is the default
// the card opens on and is not remembered between openings.
const PERIODS = ["3m", "30d", "7d"] as const;
type Period = (typeof PERIODS)[number];

interface AnalyticsResponse {
  period: Period;
  points: VisitorPoint[];
  total: number;
  hasPublication: boolean;
}

interface AnalyticsCardProps {
  slug: string;
}

/** Validate the analytics response shape at the trust boundary (no `as` cast). */
function isAnalyticsResponse(v: unknown): v is AnalyticsResponse {
  if (typeof v !== "object" || v === null) return false;
  return (
    "period" in v &&
    "points" in v &&
    Array.isArray(v.points) &&
    "total" in v &&
    typeof v.total === "number" &&
    "hasPublication" in v &&
    typeof v.hasPublication === "boolean"
  );
}

/** Format a YYYY-MM-DD day for an axis tick or tooltip (UTC: the day is a date label). */
function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Tooltip showing the bucket's day or week and its visitor count; recharts injects active/payload. */
function VisitorsTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload: SeriesBucket }>;
}): React.JSX.Element | null {
  if (active !== true || payload === undefined || payload.length === 0) return null;
  const bucket = payload[0]?.payload;
  if (bucket === undefined) return null;
  // A weekly bucket names the range it sums; a per-day point names its day.
  const when =
    bucket.endDate === bucket.date
      ? formatDay(bucket.date)
      : `${formatDay(bucket.date)} – ${formatDay(bucket.endDate)}`;
  return (
    <div className="rounded-md border bg-card px-3 py-2 text-sm shadow-xs">
      <div className="font-medium">{when}</div>
      <div className="text-muted-foreground">
        <Plural value={bucket.visitors} one="# visitor" other="# visitors" />
      </div>
    </div>
  );
}

/**
 * Visitor statistics on the project card: a per-day chart with a
 * period switcher and the period total, so the owner sees whether the site is
 * getting real traffic without wiring up an external counter. The total sits
 * beside the heading rather than as a display figure above the chart — the same
 * order the dashboard reads its counts in.
 */
export function AnalyticsCard({ slug }: AnalyticsCardProps): React.JSX.Element {
  const { t } = useLingui();
  const [period, setPeriod] = useState<Period>("3m");
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async (): Promise<void> => {
      setLoading(true);
      setError(false);
      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(slug)}/analytics?period=${period}`,
        );
        if (!res.ok) throw new Error(`status ${res.status}`);
        const json: unknown = await res.json();
        if (!isAnalyticsResponse(json)) throw new Error("unexpected analytics response shape");
        if (!cancelled) setData(json);
      } catch (_e: unknown) {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, period]);

  // The same shaping the dashboard sparklines use: at 90 days the series is drawn
  // as weekly buckets, shorter windows stay per-day. Memoised because a fresh
  // array on every render would restart the reveal animation.
  const buckets = useMemo(() => (data === null ? [] : bucketSeries(data.points)), [data]);

  const periodLabel: Record<Period, string> = {
    "3m": t`3 months`,
    "30d": t`30 days`,
    "7d": t`7 days`,
  };
  // Empty state, not a flat zero line, for a site with no publications or no
  // visits in the period.
  const isEmpty = data !== null && (!data.hasPublication || data.total === 0);
  // A period switch refetches with data already on screen: keep it mounted and
  // dimmed instead of collapsing the section. Only the very first load, with
  // nothing to show yet, falls back to the text placeholder.
  const isRefetching = loading && data !== null;
  const isFirstLoad = loading && data === null;

  return (
    <Card variant="outline" aria-busy={loading}>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h2 className="text-base font-semibold">
              <Trans>Visitors</Trans>
            </h2>
            {!error && data !== null && !isEmpty && (
              <span
                className={cn(
                  "flex items-baseline gap-1.5 transition-opacity duration-150 ease-out-quint",
                  isRefetching && "opacity-50 delay-150",
                )}
              >
                <span className="text-xl font-semibold tabular-nums">{data.total}</span>
                {/* The heading already says these are visitors; repeating the word
                    beside the figure read as "Visitors 85 visitors". */}
                <span className="text-sm text-muted-foreground">{periodLabel[period]}</span>
              </span>
            )}
          </div>
          <Switcher
            label={t`Period`}
            options={PERIODS}
            labels={periodLabel}
            value={period}
            onChange={setPeriod}
          />
        </div>
      </CardHeader>

      <CardContent>
        {isFirstLoad ? (
          // The placeholder carries the chart's own height: a 20px line of text
          // swapped for a 224px chart shoved the events feed below it down the
          // page on every visit to the project.
          <p className="flex h-56 items-center justify-center text-sm text-muted-foreground">
            <Trans>Loading…</Trans>
          </p>
        ) : error ? (
          <p className="text-sm text-muted-foreground">
            <Trans>Could not load statistics. Please try again.</Trans>
          </p>
        ) : data === null || isEmpty ? (
          <p
            className={cn(
              "flex h-56 items-center justify-center rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground transition-opacity duration-150 ease-out-quint",
              isRefetching && "opacity-50 delay-150",
            )}
          >
            <Trans>
              No visits yet — once people open your published site, they will show up here.
            </Trans>
          </p>
        ) : (
          <div
            className={cn(
              // starting: the chart replaces the loading placeholder in the same
              // box, so it fades in over it instead of cutting on one frame.
              "h-56 w-full transition-opacity duration-150 ease-out-quint starting:opacity-0",
              isRefetching && "opacity-50 delay-150",
            )}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={buckets} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <XAxis
                  dataKey="date"
                  tickFormatter={formatDay}
                  minTickGap={32}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                />
                <YAxis
                  allowDecimals={false}
                  width={32}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                />
                <Tooltip content={<VisitorsTooltip />} cursor={{ stroke: "var(--border)" }} />
                <Area
                  // Fresh mount per response so the reveal replays on every period
                  // switch. Keyed on the response's period, not the `period` state,
                  // which flips on click while `data` still holds the old response.
                  key={data.period}
                  // Monotone smoothing rather than straight segments: the daily
                  // count is a trend to read at a glance, not a set of exact
                  // readings to measure off the line. Monotone and not a plain
                  // spline because it never overshoots — the curve stays inside the
                  // values it connects and cannot dip below the zero baseline. The
                  // dashboard sparkline draws the same tangents, so a site's line
                  // keeps its shape between the two screens.
                  type="monotone"
                  dataKey="visitors"
                  stroke="var(--chart)"
                  strokeWidth={2}
                  fill="var(--chart-soft)"
                  // recharts defaults to 1500ms. isAnimationActive stays at its
                  // 'auto' default, which honours prefers-reduced-motion.
                  animationDuration={400}
                  animationEasing="ease-out"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
