// Cookieless visitor identity: the only thing we derive per request,
// kept pure so it is unit-tested without a request or a database.

import { createHash } from "node:crypto";

import { caller } from "@/extensions/caller";
import { getClientIpHeader } from "@/lib/config";

/**
 * The calendar day a visit belongs to, in the service timezone — the boundary
 * that makes a visitor "unique per day". Returns YYYY-MM-DD; en-CA formats in
 * exactly that order, and timeZone shifts the instant before the date is read.
 */
export function dayKey(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * The anonymous per-day visitor token. Hashing IP+UA with the day and a secret
 * salt means it carries no identity beyond the day and cannot be reversed to an
 * IP; the project scopes it so the same person on two sites never correlates.
 */
export function visitorHash(
  ip: string,
  userAgent: string,
  day: string,
  project: string,
  salt: string,
): string {
  return createHash("sha256")
    .update(`${salt}\0${day}\0${project}\0${ip}\0${userAgent}`)
    .digest("hex");
}

/**
 * A calendar day shifted by whole days (YYYY-MM-DD in, YYYY-MM-DD out). Used to
 * walk a reporting range; arithmetic is on the date label via UTC midnight, so
 * it never crosses a boundary the service timezone wouldn't.
 */
export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

// Substrings that mark automated clients. Not exhaustive — precise bot
// filtering is a follow-up; this skips the obvious crawlers so they
// don't inflate the count.
const BOT_PATTERN =
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|curl|wget|python-requests|headless|lighthouse|monitor|uptime|pingdom/i;

/** Whether a user-agent is an obvious bot we should not count. */
export function isLikelyBot(userAgent: string): boolean {
  return userAgent === "" || BOT_PATTERN.test(userAgent);
}

/**
 * The caller's address, as the server in front of the app reports it: the first entry of
 * the header AUTH_CLIENT_IP_HEADER names. Only that header is read — any other one a
 * client can write itself and so choose its own bucket; a lead's per-visitor window and
 * a password's pause are keyed off this, not just the counts. A request without the
 * header falls into one shared bucket.
 */
export function clientIp(req: Request): string {
  const known = caller.address(req);
  if (known !== null) return known;
  const first = req.headers.get(getClientIpHeader())?.split(",")[0]?.trim();
  return first !== undefined && first !== "" ? first : "unknown";
}
