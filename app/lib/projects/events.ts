// The project overview's events feed: what
// happened to the site, newest first, merged out of four tables.
//
// One history for everyone who reaches the project: a member let in
// this morning scrolls back through everything that happened before them, and sees
// their own actions in the list beside everybody else's. Nothing here is per viewer.

import { accessEvents, leadEvents, remarkEvents, versionEvents } from "./event-sources";
import {
  EVENTS_PAGE,
  encodeCursor,
  isBefore,
  newestFirst,
  type EventsCursor,
  type FeedEvent,
} from "./feed-cursor";

// Re-exported so every reader of the feed keeps importing from one module, while the
// ordering rule that binds the four sources lives next to them.
export { EVENTS_PAGE, decodeCursor, type EventsCursor, type FeedEvent } from "./feed-cursor";

// A feed event as it crosses to the client: the timestamp is an ISO string.
export type SerializedEvent =
  | { kind: "version"; seq: number; at: string; version: number; description: string | null }
  | { kind: "leads"; at: string; count: number; formKey: string; formLabel: string | null }
  | { kind: "remarks"; at: string; count: number; version: number }
  | { kind: "access"; at: string; id: string; member: string };

/** Serialize one event for transport. */
function serialize(event: FeedEvent): SerializedEvent {
  return { ...event, at: event.at.toISOString() };
}

/**
 * One feed page in transport shape plus its continuation cursor — shared by the
 * overview's first render and the "Show earlier" route so the two cannot disagree on
 * serialization or on when pagination stops.
 *
 * Each source is asked for a whole page and the four are merged: the newest page of
 * the union always sits inside the union of each source's newest page, so nothing is
 * missed, and the merge does the ordering four tables cannot do between them.
 */
export async function eventsPage(
  projectId: string,
  before?: EventsCursor,
): Promise<{ events: SerializedEvent[]; nextCursor: string | null }> {
  const sources = await Promise.all([
    versionEvents(projectId, before, EVENTS_PAGE),
    leadEvents(projectId, before, EVENTS_PAGE),
    remarkEvents(projectId, before, EVENTS_PAGE),
    accessEvents(projectId, before, EVENTS_PAGE),
  ]);

  const ordered = sources
    .flat()
    // Nothing here should ever be dropped: each source's SQL window is the same
    // comparison `isBefore` makes, so a row that came back is a row that belongs. It
    // is kept as an assertion of that, not as a filter — a fifth source whose window
    // disagreed with the ordering would otherwise show a row twice, once on each side
    // of a page boundary, which is the one failure this feed has already had.
    .filter((event) => before === undefined || isBefore(event, before))
    .sort(newestFirst);
  const merged = ordered.slice(0, EVENTS_PAGE);

  // The history is exhausted only when every source came back short AND the merge fit
  // in one page: four short sources can still hold more than a page between them, and
  // cutting them off here without a cursor would put the oldest events out of reach
  // for good.
  const exhausted =
    sources.every((rows) => rows.length < EVENTS_PAGE) && ordered.length <= EVENTS_PAGE;
  const last = merged.at(-1);
  return {
    events: merged.map(serialize),
    nextCursor: !exhausted && last ? encodeCursor(last) : null,
  };
}
