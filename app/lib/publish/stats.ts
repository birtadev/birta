
export type StatsPeriod = "week" | "month" | "quarter";

export interface DailyPoint {
  date: string;
  visitors: number;
}

export interface StatsData {
  points: DailyPoint[];
  total: number;
  hasPublication: boolean;
}

const STATS_BUCKET_DAYS: Record<StatsPeriod, number> = { week: 1, month: 7, quarter: 30 };
const STATS_PERIOD_PHRASE: Record<StatsPeriod, string> = {
  week: "last 7 days",
  month: "last 30 days",
  quarter: "last 3 months",
};
const STATS_BREAKDOWN_HEADER: Record<StatsPeriod, string> = {
  week: "By day:",
  month: "By week:",
  quarter: "By month:",
};

interface StatsBucket {
  label: string;
  visitors: number;
}

/** Group a gap-filled daily series into the requested reporting buckets. */
function bucketStats(points: DailyPoint[], period: StatsPeriod): StatsBucket[] {
  const size = STATS_BUCKET_DAYS[period];
  const buckets: StatsBucket[] = [];
  for (let index = 0; index < points.length; index += size) {
    const group = points.slice(index, index + size);
    if (group.length === 0) continue;
    const visitors = group.reduce((sum, point) => sum + point.visitors, 0);
    const first = group[0].date;
    const last = group[group.length - 1].date;
    buckets.push({ label: first === last ? first : `${first}…${last}`, visitors });
  }
  return buckets;
}

/** Render visitor totals and their adaptive breakdown consistently across clients. */
export function formatStats(projectName: string, period: StatsPeriod, data: StatsData): string {
  if (!data.hasPublication) {
    return "This site has not been published yet — publish it and visitor stats will appear here.";
  }
  if (data.total === 0) {
    return `No visitors recorded for ${projectName} in the ${STATS_PERIOD_PHRASE[period]} yet.`;
  }
  const lines = [
    `Visitors of ${projectName} — ${STATS_PERIOD_PHRASE[period]}: ${data.total}`,
    STATS_BREAKDOWN_HEADER[period],
  ];
  for (const bucket of bucketStats(data.points, period)) {
    lines.push(`- ${bucket.label}: ${bucket.visitors}`);
  }
  return lines.join("\n");
}
