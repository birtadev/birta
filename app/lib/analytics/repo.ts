// Data access for visitor counting. Route handlers talk to the DB only through
// here, so tests mock this module the way they mock `@/lib/projects/repo`.

import { and, count, eq, gte, inArray, isNull, lte } from "drizzle-orm";

import { dayKey, shiftDay } from "@/lib/analytics/visitor";
import { getAnalyticsConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { project, visitDaily } from "@/lib/db/schema";

export interface DailyVisitors {
  day: string;
  visitors: number;
}

/**
 * Record one anonymous visit. The composite primary key makes a repeat by the
 * same daily visitor a no-op, so this is the dedup: first hit of the day counts,
 * the rest do nothing.
 */
export async function recordVisit(
  projectId: string,
  day: string,
  visitorHash: string,
): Promise<void> {
  await getDb().insert(visitDaily).values({ projectId, day, visitorHash }).onConflictDoNothing();
}

/**
 * Per-day unique-visitor counts for a project across an inclusive day range
 * (YYYY-MM-DD). Only days with visits appear — the caller fills the gaps so an
 * empty day reads as 0, not a missing point.
 */
export async function dailyVisitors(
  projectId: string,
  from: string,
  to: string,
): Promise<DailyVisitors[]> {
  const rows = await getDb()
    .select({ day: visitDaily.day, visitors: count() })
    .from(visitDaily)
    .where(and(eq(visitDaily.projectId, projectId), gte(visitDaily.day, from), lte(visitDaily.day, to)))
    .groupBy(visitDaily.day)
    .orderBy(visitDaily.day);
  return rows.map((r) => ({ day: r.day, visitors: Number(r.visitors) }));
}

// The periods the card offers; "3m" is three 30-day months. Default
// is "3m" — what the card opens on when no period is given.
export const ANALYTICS_PERIOD_DAYS = { "7d": 7, "30d": 30, "3m": 90 } as const;
export type AnalyticsPeriod = keyof typeof ANALYTICS_PERIOD_DAYS;

/** Coerce an untrusted query param to a valid period; unknown/absent defaults to "3m". */
export function asPeriod(value: string | null): AnalyticsPeriod {
  return value === "7d" || value === "30d" || value === "3m" ? value : "3m";
}

export interface VisitorSeries {
  // Gap-filled per-day counts (oldest first): an empty day is a 0 point, not a
  // gap, so a chart draws a continuous line and the total sums the same series.
  points: { date: string; visitors: number }[];
  total: number;
}

/** The inclusive day window (YYYY-MM-DD) a period covers, ending today in the service timezone. */
function periodWindow(period: AnalyticsPeriod): { from: string; to: string } {
  const { ANALYTICS_TIMEZONE } = getAnalyticsConfig();
  const to = dayKey(new Date(), ANALYTICS_TIMEZONE);
  return { from: shiftDay(to, -(ANALYTICS_PERIOD_DAYS[period] - 1)), to };
}

/** Turn sparse per-day counts into a continuous series: every day of the window is a point. */
function gapFill(counts: Map<string, number>, from: string, to: string): VisitorSeries {
  const points: { date: string; visitors: number }[] = [];
  let total = 0;
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const visitors = counts.get(day) ?? 0;
    points.push({ date: day, visitors });
    total += visitors;
  }
  return { points, total };
}

/**
 * Gap-filled daily visitor counts and the period total for a project, the window
 * ending on today's date in the service timezone. Shared by the
 * analytics route and the online MCP so the two surfaces can't diverge.
 */
export async function visitorSeries(
  projectId: string,
  period: AnalyticsPeriod,
): Promise<VisitorSeries> {
  const { from, to } = periodWindow(period);

  const counts = new Map<string, number>();
  for (const row of await dailyVisitors(projectId, from, to)) {
    counts.set(row.day, row.visitors);
  }
  return gapFill(counts, from, to);
}

// One project's series in the all-projects breakdown, keyed by project address:
// the caller matches a series to its card by slug and renders the owner-facing
// name from the project row, so a rename cannot orphan a series.
export interface ProjectVisitorSeries extends VisitorSeries {
  slug: string;
  // Total over the equally long window immediately before this one. A count on
  // its own says nothing about direction, so the dashboard card's "+12%" needs a
  // baseline to compare against.
  prevTotal: number;
}

/**
 * Per-project gap-filled visitor series across the projects a person works with, each with
 * the preceding window's total for the trend. Projects with no visits in either window are
 * omitted — the caller reads an absent project as zero, so a flat zero series would carry
 * nothing.
 *
 * Takes the project ids rather than an account, because "the sites in this list" is
 * no longer the same set as "the sites this account owns": a shared project belongs
 * to someone else and still has a row on the member's dashboard. The
 * caller has the list already, so this asks for exactly what it draws.
 */
export async function visitorSeriesByProject(
  projectIds: string[],
  period: AnalyticsPeriod,
): Promise<ProjectVisitorSeries[]> {
  if (projectIds.length === 0) return [];
  const { from, to } = periodWindow(period);
  // One query covers both windows: the comparison window starts a full period
  // before `from`, and the split below is a lexicographic day compare (the
  // YYYY-MM-DD format sorts chronologically as text).
  const prevFrom = shiftDay(from, -ANALYTICS_PERIOD_DAYS[period]);

  const rows = await getDb()
    .select({ slug: project.slug, day: visitDaily.day, visitors: count() })
    .from(visitDaily)
    .innerJoin(project, eq(visitDaily.projectId, project.id))
    .where(
      and(
        inArray(visitDaily.projectId, projectIds),
        isNull(project.deletedAt),
        gte(visitDaily.day, prevFrom),
        lte(visitDaily.day, to),
      ),
    )
    .groupBy(project.slug, visitDaily.day)
    .orderBy(project.slug, visitDaily.day);

  const byProject = new Map<string, { counts: Map<string, number>; prevTotal: number }>();
  for (const row of rows) {
    const entry = byProject.get(row.slug) ?? { counts: new Map<string, number>(), prevTotal: 0 };
    if (row.day < from) entry.prevTotal += Number(row.visitors);
    else entry.counts.set(row.day, Number(row.visitors));
    byProject.set(row.slug, entry);
  }
  return [...byProject.entries()].map(([slug, entry]) => ({
    slug,
    prevTotal: entry.prevTotal,
    ...gapFill(entry.counts, from, to),
  }));
}

/**
 * Visitor totals per project over the last 30 days — the "N visitors" line on
 * the dashboard's project rows. Projects without visits are absent.
 */
export async function visitorTotals30d(projectIds: string[]): Promise<Map<string, number>> {
  if (projectIds.length === 0) return new Map();
  const { from, to } = periodWindow("30d");
  const rows = await getDb()
    .select({ projectId: visitDaily.projectId, visitors: count() })
    .from(visitDaily)
    .where(
      and(inArray(visitDaily.projectId, projectIds), gte(visitDaily.day, from), lte(visitDaily.day, to)),
    )
    .groupBy(visitDaily.projectId);
  return new Map(rows.map((r) => [r.projectId, Number(r.visitors)]));
}
