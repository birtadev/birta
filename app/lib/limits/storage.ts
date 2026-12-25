/**
 * How full a counted limit is — a project's space, the projects an account holds. The
 * common limits say how much there is (lib/limits); how full is "getting full" is the
 * app's own judgement, so the levels live here as constants.
 *
 * Three levels because they answer three different questions: green — nothing to
 * think about, yellow — worth knowing before the next thing you do, red — that next
 * thing may not go through, which is why only red is repeated in a project's header.
 */

/** From this share of the allowance on, a bar turns yellow. */
export const FILL_WARN_AT = 0.75;

/** From this share on, a bar turns red and a project's header carries a warning. */
export const FILL_CRITICAL_AT = 0.9;

export type FillLevel = "ok" | "warn" | "critical";

/** Which level a used/allowed pair falls into; nothing allowed reads as green. */
export function fillLevel(used: number, allowance: number): FillLevel {
  if (allowance <= 0) return "ok";
  const share = used / allowance;
  if (share >= FILL_CRITICAL_AT) return "critical";
  if (share >= FILL_WARN_AT) return "warn";
  return "ok";
}

/** How much of the allowance is taken, as a percentage capped at 100 for a bar. */
export function fillPercent(used: number, allowance: number): number {
  if (allowance <= 0) return 0;
  return Math.min(100, Math.round((used / allowance) * 100));
}

const MB = 1024 * 1024;

/**
 * Megabytes as the panel and the refusals say them: whole numbers once there is a
 * megabyte to speak of, one decimal below that — "0.4 MB" says something, "0 MB"
 * about a live site does not.
 */
export function megabytes(bytes: number): number {
  const mb = bytes / MB;
  return mb >= 1 ? Math.round(mb) : Math.round(mb * 10) / 10;
}

/**
 * The same, for a figure measured AGAINST an allowance — rounded up, so it can never
 * round down into it. "This version is 50 MB and the limit is 50 MB" leaves the
 * owner nothing to act on; 26 against 25 says what is wrong.
 */
export function megabytesUsed(bytes: number): number {
  const mb = bytes / MB;
  return mb >= 1 ? Math.ceil(mb) : Math.ceil(mb * 10) / 10;
}
