// What a row of the overview's events feed is, and how the feed walks backwards
// through four tables at once.
//
// The ordering rule is the whole of this file. Four sources share no sequence, so the
// timestamp orders them and each kind carries a key of its own to break a tie inside
// one instant; two events of different kinds are never compared by their keys, which
// is exactly what lets each kind keep a key of its own shape.

import { decodeKeyset, encodeKeyset } from "@/lib/keyset";

/**
 * One entry of the feed.
 *
 * Leads and remarks arrive COLLAPSED: a day's leads through one form
 * are one row, a day's remarks on one version are one row. The collapsing is done by
 * the database rather than by the browser, because a day split across two pages would
 * otherwise show two rows with two half-counts.
 */
export type FeedEvent =
  | { kind: "version"; seq: number; at: Date; version: number; description: string | null }
  | { kind: "leads"; at: Date; count: number; formKey: string; formLabel: string | null }
  | { kind: "remarks"; at: Date; count: number; version: number }
  | { kind: "access"; at: Date; id: string; member: string };

export type FeedEventKind = FeedEvent["kind"];

/** Keyset cursor for the feed, carrying the key of the kind it stopped on. */
export type EventsCursor =
  | { at: Date; kind: "version"; seq: number }
  | { at: Date; kind: "leads"; formKey: string }
  | { at: Date; kind: "remarks"; version: number }
  | { at: Date; kind: "access"; id: string };

// How many feed events one page holds — the initial render and each
// "Show earlier" load fetch this many.
export const EVENTS_PAGE = 10;

// Where a kind sits when two events share a timestamp. Versions come first, so a
// publish and the lead it lets in read in the order they happened; the rest is any
// stable order at all — what matters is that it is the SAME order in the comparison
// and in every source's SQL window.
const KIND_RANK: Record<FeedEventKind, number> = {
  version: 3,
  remarks: 2,
  leads: 1,
  access: 0,
};

/**
 * The fields a row is identified by, whichever side of the wire it is on: the feed's
 * own rows carry a Date and the browser's carry a string, and neither is part of the
 * key.
 */
export type FeedKeyed =
  | { kind: "version"; seq: number }
  | { kind: "leads"; formKey: string }
  | { kind: "remarks"; version: number }
  | { kind: "access"; id: string };

/** A kind's own tie-break key, as a value the two comparisons below can order. */
export function keyOf(event: FeedKeyed): string | number {
  switch (event.kind) {
    case "version":
      return event.seq;
    case "leads":
      return event.formKey;
    case "remarks":
      return event.version;
    case "access":
      return event.id;
  }
}

/** Newest first, with kind then each kind's own key breaking a shared timestamp. */
export function newestFirst(a: FeedEvent, b: FeedEvent): number {
  const byTime = b.at.getTime() - a.at.getTime();
  if (byTime !== 0) return byTime;
  const byKind = KIND_RANK[b.kind] - KIND_RANK[a.kind];
  if (byKind !== 0) return byKind;
  const [left, right] = [keyOf(a), keyOf(b)];
  return left < right ? 1 : left > right ? -1 : 0;
}

/** Whether an event is strictly older than the cursor, in that same order. */
export function isBefore(event: FeedEvent, cursor: EventsCursor): boolean {
  const at = event.at.getTime();
  const cursorAt = cursor.at.getTime();
  if (at !== cursorAt) return at < cursorAt;
  if (event.kind !== cursor.kind) return KIND_RANK[event.kind] < KIND_RANK[cursor.kind];
  return keyOf(event) < keyOf(cursor);
}

/**
 * The window one source must query for, given where the previous page stopped.
 *
 * Three answers, and which one a source gets follows from the ranks above. Same kind
 * as the cursor: compare the pair, so a shared timestamp resumes at the right key.
 * A kind that ranks AHEAD of the cursor's has already shown everything at that
 * instant, so it stops strictly before it. A kind that ranks BEHIND still has that
 * instant to come, so the instant is included.
 */
export type SourceWindow =
  | { mode: "all" }
  | { mode: "pair"; at: Date; key: string | number }
  | { mode: "before"; at: Date }
  | { mode: "atOrBefore"; at: Date };

/** Which window this kind's query should use under this cursor. */
export function windowFor(
  before: EventsCursor | undefined,
  kind: FeedEventKind,
): SourceWindow {
  if (before === undefined) return { mode: "all" };
  if (before.kind === kind) return { mode: "pair", at: before.at, key: keyOf(before) };
  return KIND_RANK[kind] > KIND_RANK[before.kind]
    ? { mode: "before", at: before.at }
    : { mode: "atOrBefore", at: before.at };
}

// seq is an int4 identity column and a version number is int4 too — a cursor beyond
// this range is garbage and must not reach the query, where Postgres would raise
// instead of paginating.
const MAX_INT4 = 2147483647;

/** A positive int4 from a cursor part, or null when it is anything else. */
function asInt4(value: string): number | null {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > MAX_INT4) return null;
  return parsed;
}

/** Encode the keyset cursor for transport: "<ISO>~<kind>~<that kind's key>". */
export function encodeCursor(event: FeedEvent): string {
  return encodeKeyset(event.at, `${event.kind}~${String(keyOf(event))}`);
}

/**
 * Decode a transport cursor; null for anything this build cannot continue from —
 * garbage, and a cursor from before the feed collapsed its leads, whose kind is simply
 * not one of these four.
 *
 * What that means for a caller is the caller's to decide, and the route decides it
 * differently depending on whether a cursor was asked for at all: no cursor is page
 * one, an unusable one is a refusal. Answering the second with page one would look
 * like success to a feed that appends what it is given.
 */
export function decodeCursor(value: string | null): EventsCursor | null {
  const decoded = decodeKeyset(value, 2);
  if (decoded === null) return null;
  const [at, rawKind, key] = decoded;
  if (rawKind === undefined || key === undefined) return null;
  if (rawKind === "leads") return { at, kind: "leads", formKey: key };
  if (rawKind === "access") return { at, kind: "access", id: key };
  if (rawKind === "version") {
    const seq = asInt4(key);
    return seq === null ? null : { at, kind: "version", seq };
  }
  if (rawKind === "remarks") {
    const version = asInt4(key);
    return version === null ? null : { at, kind: "remarks", version };
  }
  return null;
}
