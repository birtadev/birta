// The budget on what an anonymous reader may do on a version opened by link: remarks left,
// and guest identities issued.
//
// Why it exists: in the open mode the remark box is reachable by anyone holding the
// link, with no account behind it. The version's own cap (200 comments) is what
// finally stops a flood, but without this a single tab could spend it in a second,
// and the owner's only remedy would be to close the versions again.
//
// Its own window, not one shared with leads or with sharing: two actions must never
// spend each other's allowance.

import { createSlidingWindow } from "@/lib/rate-limit";

const attempts = createSlidingWindow("review-guest");

/** Record something a link reader did on this version and report whether it fit. */
export async function allowGuestRemark(
  key: string,
  windowSeconds: number,
  max: number,
): Promise<boolean> {
  return attempts.allow(key, windowSeconds, max);
}

/** Clear all counters — for tests, which share this module-level state. */
export async function resetGuestRateLimit(): Promise<void> {
  await attempts.reset();
}
