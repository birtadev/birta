// Throttle on uploads into drafts, keyed by the account and shared by all its projects
// and connections. It is spent when an address is issued: an address takes one send.

import { getUploadRateConfig } from "@/lib/config";
import { createSlidingWindow } from "@/lib/rate-limit";

const HOUR_SECONDS = 3_600;
const DAY_SECONDS = 86_400;

const hourly = createSlidingWindow("upload-hour");
const daily = createSlidingWindow("upload-day");

/** Spend one upload of this account; the refusal's text when a limit is reached. */
export async function uploadLimitRefusal(userId: string): Promise<string | null> {
  const { UPLOAD_MAX_PER_HOUR, UPLOAD_MAX_PER_DAY } = getUploadRateConfig();
  // The day is only asked first, so a call the hour refuses does not spend it.
  if (!(await daily.peek(userId, DAY_SECONDS, UPLOAD_MAX_PER_DAY))) return refusal(UPLOAD_MAX_PER_DAY, "24 hours");
  if (!(await hourly.allow(userId, HOUR_SECONDS, UPLOAD_MAX_PER_HOUR))) return refusal(UPLOAD_MAX_PER_HOUR, "hour");
  if (!(await daily.allow(userId, DAY_SECONDS, UPLOAD_MAX_PER_DAY))) return refusal(UPLOAD_MAX_PER_DAY, "24 hours");
  return null;
}

/** What the agent reads: the limit, and how to need fewer uploads. */
function refusal(max: number, period: string): string {
  return (
    `Upload limit reached: ${max} uploads per ${period} for one account. No address was issued; try again later. ` +
    "One upload can carry many files, so put all the changes into a single send."
  );
}
