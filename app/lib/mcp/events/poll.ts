// Poll delivery of Birta's MCP events (SEP-3415, the events extension): the agent asks for
// what happened since its cursor, so it needs no public address and the server keeps no
// subscription. The stored mentions are the log; the cursor is the position (creation
// time and id) of the last mention handed out, so deleting that mention loses nothing.
// Clients that cannot take a webhook — Claude Code among them — subscribe this way.
// A cursor is trusted for its shape only: every query is scoped to the caller's own log,
// so someone else's cursor is just a place in it. Positions follow insert time, not commit
// time; a mention is one autocommit insert, so a later one overtaking it is left as is.

import { latestMentionPosition, mentionsAfter, type MentionPosition } from "@/lib/review/agent-mentions";
import { onlineHandle } from "@/lib/review/agent-handles";
import type { McpCaller } from "@/lib/mcp/session";

import { mentionData, MENTION_EVENT } from "./deliver";
import { checkEvent, EventErrorCode, fail } from "./subscriptions";

// Mentions are written by people: a quarter of a minute between polls loses nothing.
export const NEXT_POLL_MS = 15_000;
// A page larger than this is cut and continued with hasMore.
export const MAX_EVENTS = 100;
// The cursor of a log with nothing in it yet: every mention made later is after it.
const START = "start";
const MENTION_PREFIX = "m_";
// m_<UTC time with microseconds>_<mention id>, as positionCursor writes it; Postgres has no year 0.
const POSITION = /^m_([1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)_([0-9a-f-]{36})$/;

/** What `events/poll` received, already shaped by its schema. */
export interface PollParams {
  name: string;
  arguments?: Record<string, unknown> | undefined;
  cursor?: string | null | undefined;
  maxEvents?: number | undefined;
}

/** One occurrence as the extension carries it; poll keeps the cursor at the response level. */
interface PolledEvent {
  [key: string]: unknown;
  eventId: string;
  name: string;
  timestamp: string;
  data: Record<string, string | number | null>;
}

/** What `events/poll` answers. */
export interface PollResult {
  [key: string]: unknown;
  events: PolledEvent[];
  cursor: string;
  truncated: boolean;
  hasMore: boolean;
  nextPollMs: number;
}

/** Answer one poll of the caller's agent for its mentions. */
export async function poll(caller: McpCaller, params: PollParams): Promise<PollResult> {
  checkEvent(params.name, params.arguments);
  const agent = await onlineHandle(caller.clientId);
  if (!agent) fail(EventErrorCode.Forbidden, "This connection has no short name to be mentioned by");
  const limit = Math.min(MAX_EVENTS, Math.max(1, params.maxEvents ?? MAX_EVENTS));
  const now = async (truncated: boolean): Promise<PollResult> =>
    answer([], await currentCursor(caller.userId, agent.handle), truncated, false);

  // null (or absent) is "start from now": nothing back, only where to continue.
  if (params.cursor === null || params.cursor === undefined) return await now(false);
  const after = parseCursor(params.cursor);
  // A cursor we never gave: a fresh place and a possible gap, not an error.
  if (after === undefined) return await now(true);
  const page = await mentionsAfter(caller.userId, agent.handle, after, limit);
  const events = page.mentions.map((mention) => ({
    eventId: mention.id,
    name: MENTION_EVENT,
    timestamp: mention.mentionedAt.toISOString(),
    data: mentionData(mention),
  }));
  return answer(events, positionCursor(page.last), false, page.hasMore);
}

/** Shape the result; the pacing hint is always the same. */
function answer(events: PolledEvent[], cursor: string, truncated: boolean, hasMore: boolean): PollResult {
  return { events, cursor, truncated, hasMore, nextPollMs: NEXT_POLL_MS };
}

/** The cursor that means "now": after the latest mention, or the start of an empty log. */
async function currentCursor(userId: string, handle: string): Promise<string> {
  return positionCursor(await latestMentionPosition(userId, handle));
}

/** The cursor for a place in the log; null is the start of a log with nothing in it. */
function positionCursor(position: MentionPosition | null): string {
  return position === null ? START : `${MENTION_PREFIX}${position.at}_${position.id}`;
}

/** The position a cursor continues after (null: from the start), undefined when it is not ours. */
function parseCursor(cursor: string): MentionPosition | null | undefined {
  if (cursor === START) return null;
  const match = POSITION.exec(cursor);
  if (!match?.[1] || !match[2]) return undefined;
  // A date that only looks right (Feb 31) would fail in the database; it must round-trip.
  const parsed = new Date(match[1]);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 19) !== match[1].slice(0, 19)) return undefined;
  return { at: match[1], id: match[2] };
}
