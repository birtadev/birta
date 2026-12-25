// The dashboard analytics response as it crosses the API boundary — shared by
// the chart (fetch validation) and the route tests, so the shape can't drift.

import type { AnalyticsPeriod } from "./repo";

export interface VisitorPoint {
  date: string;
  visitors: number;
}

export interface ProjectSeries {
  // The project address — the stable key the grid matches a card by.
  slug: string;
  points: VisitorPoint[];
  total: number;
  // The preceding window's total, the baseline for the card's trend figure.
  prevTotal: number;
}

export interface DashboardAnalyticsResponse {
  period: AnalyticsPeriod;
  series: ProjectSeries[];
}

/** One chart point has a day label and a count — anything else is drift. */
function isVisitorPoint(p: unknown): p is VisitorPoint {
  return (
    typeof p === "object" &&
    p !== null &&
    "date" in p &&
    typeof p.date === "string" &&
    "visitors" in p &&
    typeof p.visitors === "number"
  );
}

/** Validate the response shape at the trust boundary (no `as` cast). */
export function isDashboardAnalyticsResponse(v: unknown): v is DashboardAnalyticsResponse {
  if (typeof v !== "object" || v === null) return false;
  if (!("period" in v) || !("series" in v) || !Array.isArray(v.series)) return false;
  return v.series.every(
    (s: unknown) =>
      typeof s === "object" &&
      s !== null &&
      "slug" in s &&
      typeof s.slug === "string" &&
      "points" in s &&
      Array.isArray(s.points) &&
      s.points.every(isVisitorPoint) &&
      "total" in s &&
      typeof s.total === "number" &&
      "prevTotal" in s &&
      typeof s.prevTotal === "number",
  );
}
