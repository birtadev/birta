// Where Better Auth keeps its own per-IP rate-limit records: Postgres, so the app's
// machines share one count per client address and a deploy does not reset it. Its
// built-in storages are process memory (per machine) or a table it would create under
// its own name; this is the third option it offers — an atomic consume over our table.

import { lt, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { logger } from "@/lib/logger";
import { authRateLimit } from "@/lib/db/schema";

/** The storage hook Better Auth accepts as `rateLimit.customStorage`. */
export interface AuthRateLimitStorage {
  consume(key: string, rule: { window: number; max: number }): Promise<{ allowed: boolean; retryAfter: number | null }>;
}

// How often one process drops records no rule can still read; see `retentionSeconds`.
const SWEEP_INTERVAL_MS = 10 * 60 * 1000;

/**
 * The storage, keeping a record for `retentionSeconds` after its last request — at
 * least the longest window any auth rule uses, so a sweep never forgets a count
 * that is still in force. Better Auth's own rules use 10 and 60 seconds; ours use the
 * resend window, which the caller passes.
 *
 * Counting is Better Auth's: a request inside the window counts and moves the window's
 * end; once the window has passed the count starts again at one; a refused request
 * changes nothing but marks the row as over the limit (max + 1).
 */
export function authRateLimitStorage(longestWindowSeconds: number): AuthRateLimitStorage {
  const retentionMs = Math.max(60, longestWindowSeconds) * 1000;
  let lastSweepAt = 0;
  return {
    async consume(key, rule) {
      const now = Date.now();
      if (now - lastSweepAt >= SWEEP_INTERVAL_MS) {
        lastSweepAt = now;
        try {
          await getDb().delete(authRateLimit).where(lt(authRateLimit.lastRequest, now - retentionMs));
        } catch (error: unknown) {
          // Housekeeping must not fail the sign-in it rides on; the next request tries again.
          lastSweepAt = 0;
          logger.warn("auth rate-limit sweep failed", { error: String(error) });
        }
      }
      const windowMs = rule.window * 1000;
      const expired = sql`${now} - ${authRateLimit.lastRequest} >= ${windowMs}`;
      const under = sql`${authRateLimit.count} < ${rule.max}`;
      // One statement, so two machines counting the same key cannot both pass a stale read.
      const [row] = await getDb()
        .insert(authRateLimit)
        .values({ key, count: 1, lastRequest: now })
        .onConflictDoUpdate({
          target: authRateLimit.key,
          set: {
            count: sql`CASE WHEN ${expired} THEN 1 WHEN ${under} THEN ${authRateLimit.count} + 1 ELSE ${rule.max + 1} END`,
            lastRequest: sql`CASE WHEN ${expired} OR ${under} THEN ${now} ELSE ${authRateLimit.lastRequest} END`,
          },
        })
        .returning({ count: authRateLimit.count, lastRequest: authRateLimit.lastRequest });
      if (row === undefined || row.count <= rule.max) return { allowed: true, retryAfter: null };
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((row.lastRequest + windowMs - now) / 1000)) };
    },
  };
}
