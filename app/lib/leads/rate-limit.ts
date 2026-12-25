// Sliding window for one visitor's submissions. Keyed by the anonymous
// per-day visitor token, never by an IP, so nothing identifying is held. The
// per-project window is what actually caps a flood.

import { createSlidingWindow } from "@/lib/rate-limit";

const attempts = createSlidingWindow("lead-submission");

/** Record a submission from this visitor and report whether it stayed within budget. */
export async function allowLeadSubmission(
  visitor: string,
  windowSeconds: number,
  max: number,
): Promise<boolean> {
  return attempts.allow(visitor, windowSeconds, max);
}

/** Clear all counters — for tests, which share this module-level state. */
export async function resetLeadRateLimit(): Promise<void> {
  await attempts.reset();
}
