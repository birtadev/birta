// Throttle for giving someone access to a project. Keyed by the account
// asking, from its verified session.
//
// Why this needs a limit at all: the refusals the owner must read tell "no account
// uses that email yet" apart from "that person already has access", which is exactly
// what an account-existence probe wants. The owner needs that wording, so it stays; what
// this stops is running it over a list. Its own budget, not the domain-verify one —
// two actions must not spend each other's allowance.

import { createSlidingWindow } from "@/lib/rate-limit";

const grants = createSlidingWindow("access-grant");

// The two calls that name a whole LIST of addresses at once — creating a project and
// sharing an existing one from an agent — each spend from an allowance of their own, sized
// for a list. Three windows rather than one, because no two actions may spend each
// other's: neither a run of creations nor a list-share may close the access block on
// Settings, whose field names one address at a time, and a creation's allowance may not be
// reachable by sharing one project over and over.
const creates = createSlidingWindow("access-create-emails");
const shares = createSlidingWindow("access-share-emails");

/**
 * Record attempts by this account and report whether they stayed within budget.
 *
 * `count` is how many EMAILS are being asked about, not how many requests were made:
 * what the budget bounds is the disclosure, and one request naming twenty addresses
 * discloses twenty times as much as one naming one (projects are created with a
 * list). Either the whole batch fits or none of it is spent — a partial spend would
 * refuse the caller and charge them for it.
 */
export async function allowGrantAttempt(
  userId: string,
  windowSeconds: number,
  max: number,
  count = 1,
): Promise<boolean> {
  return grants.allow(userId, windowSeconds, max, count);
}

/**
 * The same, for the addresses one project CREATION names. Counted per
 * address for the same reason, out of an allowance sized for a list — the panel's
 * one-at-a-time field must stay usable after one of these.
 */
export async function allowCreateEmailsAttempt(
  userId: string,
  windowSeconds: number,
  max: number,
  count: number,
): Promise<boolean> {
  return creates.allow(userId, windowSeconds, max, count);
}

/**
 * The same, for the addresses one SHARE names. Its own allowance again: a
 * creation is bounded by the projects an account may hold, while sharing an existing project is not
 * bounded by anything but this.
 */
export async function allowShareEmailsAttempt(
  userId: string,
  windowSeconds: number,
  max: number,
  count: number,
): Promise<boolean> {
  return shares.allow(userId, windowSeconds, max, count);
}

/** Clear all counters — for tests, which share this module-level state. */
export async function resetGrantRateLimit(): Promise<void> {
  await grants.reset();
  await creates.reset();
  await shares.reset();
}
