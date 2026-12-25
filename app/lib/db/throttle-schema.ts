import { bigint, bigserial, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One counted attempt of one throttled action. Kept in Postgres rather than in a
 * process's memory so every machine of the app spends the same budget and a deploy
 * forgives nobody.
 * `expires_at` is when the attempt stops counting in its own window, which is what
 * lets one sweep clear every bucket whatever its window.
 */
export const throttleHit = pgTable(
  "throttle_hit",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    bucket: text("bucket").notNull(),
    key: text("key").notNull(),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (t) => [
    index("throttle_hit_bucket_key_at_idx").on(t.bucket, t.key, t.at),
    index("throttle_hit_expires_at_idx").on(t.expiresAt),
  ],
);

/** Wrong passwords in a row for one address, shared by every machine. */
export const passwordStreak = pgTable("password_streak", {
  email: text("email").primaryKey(),
  failures: integer("failures").notNull(),
  lastFailureAt: timestamp("last_failure_at", { withTimezone: true, mode: "date" }).notNull(),
});

/** Better Auth's own per-IP rate-limit records, in the shape its storage hook trades. */
export const authRateLimit = pgTable(
  "auth_rate_limit",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  (t) => [index("auth_rate_limit_last_request_idx").on(t.lastRequest)],
);
