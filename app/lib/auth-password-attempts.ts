/**
 * How many times in a row a password may be got wrong for one address, and how long
 * the wait is once they run out. Both numbers come from the one-time code:
 * the tries are the ones `user auth` gives for entering a code, and the pause is the
 * one it measures before the next code may be asked for.
 *
 * Counted by ADDRESS, not by client IP: someone guessing one account's password can
 * come from any number of addresses, and the account is the thing this exists to
 * protect. The same reasoning as the per-address resend guard in lib/auth.ts.
 *
 * "In a row" is what is counted, so a sign-in that works wipes the streak. A streak
 * also decays on its own: an address that has been quiet for longer than the pause
 * starts from zero again.
 *
 * Kept in Postgres (password_streak) so every machine of the app counts the same
 * streak and a deploy does not hand out a fresh set of tries.
 */

import { eq, lt, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { passwordStreak } from "@/lib/db/schema";

export interface PasswordAttempts {
  /**
   * Seconds this address must wait before the password step lets it try again, or 0
   * while it still has tries left. Records nothing — a refused attempt must not
   * lengthen its own pause.
   */
  retryAfterSeconds(email: string, cooldownSeconds: number, max: number): Promise<number>;
  /** Count one wrong pair for this address. */
  record(email: string, cooldownSeconds: number): Promise<void>;
  /** A sign-in that worked: the streak is over. */
  clear(email: string): Promise<void>;
  /** Drop every streak — for tests, which share one database per file. */
  reset(): Promise<void>;
}

// How often one process drops streaks that have decayed. The key comes from an
// unauthenticated request, so someone naming a fresh address every time adds a row
// per attempt; a decayed row never changes a verdict, this only bounds the table.
const SWEEP_INTERVAL_MS = 10 * 60 * 1000;

let lastSweepAt = 0;

/** Addresses spell one account, and the account row spells them lowercased. */
function key(email: string): string {
  return email.toLowerCase();
}

/** The shared streak store; one per auth instance reads the same rows. */
export function createPasswordAttempts(): PasswordAttempts {
  return {
    async retryAfterSeconds(email: string, cooldownSeconds: number, max: number): Promise<number> {
      const [streak] = await getDb()
        .select()
        .from(passwordStreak)
        .where(eq(passwordStreak.email, key(email)))
        .limit(1);
      if (!streak || streak.failures < max) return 0;
      const remaining = streak.lastFailureAt.getTime() + cooldownSeconds * 1000 - Date.now();
      // At least one second while the wait is real: a message saying "try again in
      // 0 sec" next to a step that refuses would be a lie by rounding.
      return remaining > 0 ? Math.max(1, Math.ceil(remaining / 1000)) : 0;
    },

    async record(email: string, cooldownSeconds: number): Promise<void> {
      // Date.now, not new Date(): tests move the clock by replacing Date.now.
      const now = new Date(Date.now());
      const decayedBefore = new Date(now.getTime() - cooldownSeconds * 1000);
      if (now.getTime() - lastSweepAt >= SWEEP_INTERVAL_MS) {
        lastSweepAt = now.getTime();
        await getDb().delete(passwordStreak).where(lt(passwordStreak.lastFailureAt, decayedBefore));
      }
      // One statement, so two machines counting the same address at once add up
      // instead of overwriting each other. A streak quiet for longer than the pause
      // restarts at one.
      await getDb()
        .insert(passwordStreak)
        .values({ email: key(email), failures: 1, lastFailureAt: now })
        .onConflictDoUpdate({
          target: passwordStreak.email,
          set: {
            failures: sql`case when ${passwordStreak.lastFailureAt} < ${decayedBefore.toISOString()}::timestamptz then 1 else ${passwordStreak.failures} + 1 end`,
            lastFailureAt: now,
          },
        });
    },

    async clear(email: string): Promise<void> {
      await getDb().delete(passwordStreak).where(eq(passwordStreak.email, key(email)));
    },

    async reset(): Promise<void> {
      await getDb().delete(passwordStreak);
    },
  };
}
