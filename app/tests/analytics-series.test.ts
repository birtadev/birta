// The chart-side bucketing shared by the dashboard sparklines and the project
// chart: the two surfaces must draw the same shape for the same series.

import { expect, test } from "bun:test";

import type { VisitorPoint } from "@/lib/analytics/response";
import { bucketSeries, SERIES_BUCKET_DAYS, SERIES_MAX_POINTS } from "@/lib/analytics/series";
import { shiftDay } from "@/lib/analytics/visitor";

/** A gap-filled daily series of `days` points, the way the repo hands it over. */
function series(days: number, visitorsFor: (i: number) => number): VisitorPoint[] {
  const points: VisitorPoint[] = [];
  let day = "2026-05-02";
  for (let i = 0; i < days; i++) {
    points.push({ date: day, visitors: visitorsFor(i) });
    day = shiftDay(day, 1);
  }
  return points;
}

test("a short series passes through as one bucket per day", () => {
  const points = series(SERIES_MAX_POINTS, () => 3);
  const buckets = bucketSeries(points);

  expect(buckets).toHaveLength(points.length);
  // date === endDate is what marks a per-day point downstream: the tooltip names
  // one day rather than a range.
  expect(buckets[0]).toEqual({ date: "2026-05-02", endDate: "2026-05-02", visitors: 3 });
  expect(buckets.every((b) => b.date === b.endDate)).toBe(true);
});

test("a long series collapses into weekly buckets that sum the days", () => {
  // 90 days is the "3 months" window: 12 full weeks plus a trailing 6-day bucket.
  const points = series(90, () => 2);
  const buckets = bucketSeries(points);

  expect(buckets).toHaveLength(13);
  expect(buckets[0]).toEqual({ date: "2026-05-02", endDate: "2026-05-08", visitors: 14 });
  // The short trailing bucket is 6 days, so it understates its week by a seventh.
  expect(buckets[12]).toEqual({ date: "2026-07-25", endDate: "2026-07-30", visitors: 12 });
  // Sums, not averages: the buckets add up to the total shown above the chart.
  expect(buckets.reduce((acc, b) => acc + b.visitors, 0)).toBe(180);
});

test("bucket boundaries follow the window, not the calendar week", () => {
  // Traffic on the window's first day only: it lands in the first bucket even
  // though 2026-05-02 is a Saturday, so no bucket is ever silently dropped.
  const buckets = bucketSeries(series(90, (i) => (i === 0 ? 5 : 0)));

  expect(buckets[0]?.visitors).toBe(5);
  expect(buckets.slice(1).every((b) => b.visitors === 0)).toBe(true);
});

test("the bucket count stays inside the readable range", () => {
  // The threshold exists so a card-sized sparkline never draws a hairball: every
  // window the periods offer must come out under it once bucketed.
  for (const days of [SERIES_MAX_POINTS + 1, 90]) {
    const buckets = bucketSeries(series(days, () => 1));
    expect(buckets.length).toBe(Math.ceil(days / SERIES_BUCKET_DAYS));
    expect(buckets.length).toBeLessThanOrEqual(SERIES_MAX_POINTS);
  }
});

test("an empty series buckets to nothing", () => {
  expect(bucketSeries([])).toEqual([]);
});
