// Chart-side shaping of a visitor series, shared by the dashboard sparklines and
// the project chart so the same site's traffic draws the same shape on both.

import type { VisitorPoint } from "./response";

// Above this many points a line stops reading as a trend: the 90 daily values of
// the "3 months" window are a hairball whose weekday rhythm hides the shape, in a
// card-sized sparkline and in the full chart alike. 30 and 7 days stay per-day.
export const SERIES_MAX_POINTS = 45;
export const SERIES_BUCKET_DAYS = 7;

export interface SeriesBucket {
  // The days the bucket covers, inclusive (YYYY-MM-DD). Equal to each other for
  // an unbucketed per-day point, which is what tells the two apart downstream.
  date: string;
  endDate: string;
  visitors: number;
}

/**
 * Collapse a long daily series into weekly buckets, or pass a short one through
 * unchanged. Sums rather than averages: the buckets then add up to the period
 * total shown above the chart, and the y-axis and tooltip keep counting
 * visitors. The 90-day window leaves a trailing bucket of 6 days out of 7, so
 * the short bucket understates its week by a seventh at most.
 */
export function bucketSeries(points: VisitorPoint[]): SeriesBucket[] {
  if (points.length <= SERIES_MAX_POINTS) {
    return points.map((p) => ({ date: p.date, endDate: p.date, visitors: p.visitors }));
  }
  const buckets: SeriesBucket[] = [];
  for (let i = 0; i < points.length; i += SERIES_BUCKET_DAYS) {
    const week = points.slice(i, i + SERIES_BUCKET_DAYS);
    // Non-null: the slice of a non-empty array at an in-range index has both ends.
    const first = week[0]!;
    const last = week[week.length - 1]!;
    buckets.push({
      date: first.date,
      endDate: last.date,
      visitors: week.reduce((acc, p) => acc + p.visitors, 0),
    });
  }
  return buckets;
}
