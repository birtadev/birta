// The sliding window every throttle in the app shares: domain verification,
// giving someone access to a project, the auth code sends and the rest.
//
// Kept in Postgres (throttle_hit), not in a process's memory: the app runs on more than
// one machine, and a counter per machine would multiply every budget by the machine count,
// while a deploy would reset all of them.
//
// Each throttled action is a BUCKET of its own: two actions must never spend each
// other's allowance, so every caller names a bucket no other caller uses.

import { and, eq, gt, lt, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { logger } from "@/lib/logger";
import { throttleHit } from "@/lib/db/schema";

/** One independent budget: separate windows must not spend each other's allowance. */
export interface SlidingWindow {
  /**
   * Record `count` attempts for this key and report whether they stayed within budget.
   * All or nothing: a batch that does not fit spends none of the allowance, so a
   * refused caller is not also charged for the refusal.
   */
  allow(key: string, windowSeconds: number, max: number, count?: number): Promise<boolean>;
  /**
   * Whether `count` attempts would fit, recording nothing. For an action guarded by TWO
   * budgets: asking both before either is spent is the only way a call refused by the
   * second one does not eat the first one's allowance.
   */
  peek(key: string, windowSeconds: number, max: number, count?: number): Promise<boolean>;
  /** Clear this bucket's counters — for tests, which share one database per file. */
  reset(): Promise<void>;
}

// How often one process clears attempts that stopped counting. Expired rows never
// change a verdict (every count reads only its own window), so this only bounds the
// table's size; the per-key read stays an index range whatever is left behind.
const SWEEP_INTERVAL_MS = 10 * 60 * 1000;

let lastSweepAt = 0;

/** Drop every attempt past its own window, at most once per interval per process. */
async function sweepExpired(now: Date): Promise<void> {
  if (now.getTime() - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now.getTime();
  try {
    await getDb().delete(throttleHit).where(lt(throttleHit.expiresAt, now));
  } catch (error: unknown) {
    // Housekeeping must not fail the request it rides on; the next one tries again.
    lastSweepAt = 0;
    logger.warn("throttle sweep failed", { error: String(error) });
  }
}

/** Attempts of this key still inside the window, read under whatever lock the caller holds. */
async function countRecent(
  db: Pick<ReturnType<typeof getDb>, "select">,
  bucket: string,
  key: string,
  cutoff: Date,
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(throttleHit)
    .where(and(eq(throttleHit.bucket, bucket), eq(throttleHit.key, key), gt(throttleHit.at, cutoff)));
  return row?.n ?? 0;
}

/**
 * A fresh window over its own bucket. The bucket name is the identity: two windows
 * with the same name spend one allowance, which is right for the same action built
 * twice (an auth instance per test) and wrong for two different actions.
 */
export function createSlidingWindow(bucket: string): SlidingWindow {
  return {
    async allow(key: string, windowSeconds: number, max: number, count = 1): Promise<boolean> {
      // Date.now, not new Date(): tests move the clock by replacing Date.now.
      const now = new Date(Date.now());
      const cutoff = new Date(now.getTime() - windowSeconds * 1000);
      const expiresAt = new Date(now.getTime() + windowSeconds * 1000);
      await sweepExpired(now);
      return getDb().transaction(async (tx) => {
        // Serialise the read-then-write per key across machines: without it two
        // concurrent calls both read "one left" and both spend it.
        // The two-key form keeps bucket and key apart without a separator to escape.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${bucket}), hashtext(${key}))`);
        const recent = await countRecent(tx, bucket, key, cutoff);
        if (recent + count > max) return false;
        await tx
          .insert(throttleHit)
          .values(Array.from({ length: count }, () => ({ bucket, key, at: now, expiresAt })));
        return true;
      });
    },
    async peek(key: string, windowSeconds: number, max: number, count = 1): Promise<boolean> {
      const cutoff = new Date(Date.now() - windowSeconds * 1000);
      return (await countRecent(getDb(), bucket, key, cutoff)) + count <= max;
    },
    async reset(): Promise<void> {
      await getDb().delete(throttleHit).where(eq(throttleHit.bucket, bucket));
    },
  };
}
