/**
 * What an agent is told when it runs into a common limit. One owner of the
 * wording: the answer names the limit and what
 * is taken, and what keeps working.
 *
 * The sentences are English and machine-facing: they are read by a model, which then
 * speaks to the owner in its own words. The panel writes its own translated copy.
 */

import type { Quota } from "./index";
import { megabytes, megabytesUsed } from "./storage";

/** Creating one more project would go past the ceiling. */
export function projectLimitRefusal(quota: Quota): string {
  return [
    `Nothing was created: this account holds ${quota.used} of the ${quota.limit} projects an account may have.`,
    "The projects that exist keep working and can still be published to.",
  ].join(" ");
}

/** The version being published does not fit the space one project has. */
export function storageLimitRefusal(opts: { sizeBytes: number; allowanceBytes: number }): string {
  return [
    `Nothing was published: this version is ${megabytesUsed(opts.sizeBytes)} MB and one project ` +
      `version may weigh ${megabytes(opts.allowanceBytes)} MB.`,
    "The version that is live stays live and keeps opening.",
  ].join(" ");
}

/**
 * One send to a draft's upload address is bigger than the space one project
 * has — measured on the send itself, so the draft is untouched.
 */
export function uploadStorageRefusal(opts: { allowanceBytes: number }): string {
  return [
    `Nothing was written: the files in this send come to more than the ${megabytes(opts.allowanceBytes)} MB ` +
      "one project version may weigh.",
    "The draft is unchanged; the same files can go in several smaller sends, each to a new upload address.",
  ].join(" ");
}
