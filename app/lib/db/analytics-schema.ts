import { date, pgTable, primaryKey, text } from "drizzle-orm/pg-core";

import { project } from "@/lib/db/projects-schema";

// One row per (project, calendar day, anonymous visitor) — a cookieless daily
// unique. The visitor is a daily-rotating hash of IP+UA+day+salt, so
// it carries no identity beyond the day and the same person on two days is two
// rows. The composite primary key both dedupes a repeat visit within the day
// (insert ... on conflict do nothing) and serves the per-day count read by
// range scan over its (project_id, day) prefix.
export const visitDaily = pgTable(
  "visit_daily",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // Calendar day in the service timezone (ANALYTICS_TIMEZONE); stored as a
    // bare date so the day boundary is fixed at write time, not re-derived.
    day: date("day").notNull(),
    visitorHash: text("visitor_hash").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.day, table.visitorHash] }),
  ],
);
