// A person's own connected agent called into a thread by "@<short name>".
//
// The mention is written once, when the new message carries it, and only for a short
// name the person really has an agent under; any other "@word" stays text. From there
// it reaches the agent two ways: at once as an MCP event when the agent receives them,
// and on request, when the agent asks for its mentions — every one by its person in a
// thread still open, so an agent that was away loses nothing it was asked for.

import { randomUUID } from "node:crypto";

import type { MentionList } from "@/lib/publish";
import { and, asc, desc, eq, isNull, sql, type SQL } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { project, publication, reviewAgentMention, reviewMessage, reviewThread } from "@/lib/db/schema";
import { errorMessage, logQuietly } from "@/lib/logger";
import { roleInProject } from "@/lib/projects/access";
import { signatureFor } from "@/lib/projects/authors";
import { findDraft, type Project } from "@/lib/projects/repo";
import { canMention } from "@/lib/projects/roles";
import { deliverMention } from "@/lib/mcp/events/deliver";

import { connectedAgents } from "./agent-handles";

// "@name" as a word of its own: not inside an email or a longer word, and not the start
// of a domain like "@claude.ai". Punctuation after it still counts. The same edges the
// built-in agent's "@birta" has (mentions.ts).
const HANDLE = /(?<![\p{L}\p{N}_@.+-])@([a-z0-9][a-z0-9-]*)(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}])/giu;

/** One mention as the agent reads it. */
export interface AgentMention {
  id: string;
  project: string;
  projectName: string;
  thread: number;
  // The version the thread is answered on: the draft, else the one on the address.
  version: number | null;
  message: string;
  author: string;
  mentionedAt: Date;
}

/** Every short name a text mentions, lowercased, each once. */
export function mentionedHandles(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.matchAll(HANDLE)) {
    const handle = match[1];
    if (handle !== undefined) found.add(handle.toLowerCase());
  }
  return found;
}

/**
 * Record the mentions of the person's own agents a new message makes and hand each to
 * the agents receiving events. The caller has already checked the person may mention.
 */
export async function noteAgentMentions(
  userId: string,
  threadId: string,
  messageId: string,
  body: string,
): Promise<number> {
  const handles = mentionedHandles(body);
  if (handles.size === 0) return 0;
  const agents = await connectedAgents(userId);
  const called = agents.filter((agent) => handles.has(agent.handle)).map((agent) => agent.handle);
  if (called.length === 0) return 0;
  const rows = called.map((handle) => ({ id: randomUUID(), threadId, messageId, userId, handle }));
  await getDb().insert(reviewAgentMention).values(rows).onConflictDoNothing();
  // A row the insert dropped as a duplicate is announced in vain: announce re-reads it by
  // id and finds nothing, so nothing is sent twice.
  for (const row of rows) {
    void announceQuietly(row.id, userId, row.handle);
  }
  return rows.length;
}

/** Announce without letting a failure reach the message that was just saved. */
async function announceQuietly(mentionId: string, userId: string, handle: string): Promise<void> {
  try {
    await announce(mentionId, userId, handle);
  } catch (error: unknown) {
    logQuietly("error", "review.agent_mention_event_failed", { error: errorMessage(error) });
  }
}

/** Push one mention to this person's agents under that short name that receive events. */
async function announce(mentionId: string, userId: string, handle: string): Promise<void> {
  const [mention] = await readMentions(userId, handle, mentionId);
  if (mention) await deliverMention(userId, handle, mention);
}

/** The person's mentions of one agent in threads still open, newest first. */
export async function listAgentMentions(userId: string, handle: string): Promise<AgentMention[]> {
  return await readMentions(userId, handle, null);
}

/** What list_mentions answers for an agent with this short name, or with none. */
export async function mentionList(userId: string, handle: string | null): Promise<MentionList> {
  if (handle === null) return { handle: null, mentions: [] };
  const mentions = await listAgentMentions(userId, handle);
  return {
    handle,
    mentions: mentions.map((mention) => ({ ...mention, mentionedAt: mention.mentionedAt.toISOString() })),
  };
}

/** A place in the person's mention log: the creation time as Postgres spells it, and the id. */
export interface MentionPosition {
  // UTC with microseconds, so a position read back compares exactly in the database.
  at: string;
  id: string;
}

/** A page of mentions after a position, oldest first, as events/poll reads them. */
export interface MentionPage {
  mentions: AgentMention[];
  // The last row the page passed over, kept or not: where the next page starts.
  last: MentionPosition | null;
  hasMore: boolean;
}

// The creation time in a form that survives a round trip through a cursor without rounding.
const POSITION_AT = sql<string>`to_char(${reviewAgentMention.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * The mentions made after a position (all of them when null), oldest first, at most
 * `limit`. The position need not name a row that still exists: a deleted thread does not
 * lose the place.
 */
export async function mentionsAfter(
  userId: string,
  handle: string,
  after: MentionPosition | null,
  limit: number,
): Promise<MentionPage> {
  const since =
    after === null
      ? undefined
      : sql`(${reviewAgentMention.createdAt}, ${reviewAgentMention.id}) > (${after.at}::timestamptz, ${after.id})`;
  const rows = await mentionRows(userId, handle, since, "oldest", limit + 1);
  const page = rows.slice(0, limit);
  const tail = page.at(-1);
  return {
    mentions: await toMentions(userId, page),
    last: tail ? { at: tail.at, id: tail.mention.id } : after,
    hasMore: rows.length > limit,
  };
}

/** The person's latest mention of this agent, open thread or not: "now" for a cursor. */
export async function latestMentionPosition(userId: string, handle: string): Promise<MentionPosition | null> {
  const [row] = await getDb()
    .select({ id: reviewAgentMention.id, at: POSITION_AT })
    .from(reviewAgentMention)
    .where(and(eq(reviewAgentMention.userId, userId), eq(reviewAgentMention.handle, handle)))
    .orderBy(desc(reviewAgentMention.createdAt), desc(reviewAgentMention.id))
    .limit(1);
  return row ?? null;
}

/** The mentions in open threads of live projects where the person may still mention. */
async function readMentions(userId: string, handle: string, only: string | null): Promise<AgentMention[]> {
  const rows = await mentionRows(userId, handle, only === null ? undefined : eq(reviewAgentMention.id, only), "newest");
  return await toMentions(userId, rows);
}

type MentionRow = Awaited<ReturnType<typeof mentionRows>>[number];

/** The person's mention rows of one agent in open threads of live projects. */
async function mentionRows(
  userId: string,
  handle: string,
  extra: SQL | undefined,
  order: "newest" | "oldest",
  limit?: number,
) {
  const query = getDb()
    .select({ mention: reviewAgentMention, at: POSITION_AT, thread: reviewThread, message: reviewMessage, project })
    .from(reviewAgentMention)
    .innerJoin(reviewThread, eq(reviewThread.id, reviewAgentMention.threadId))
    .innerJoin(reviewMessage, eq(reviewMessage.id, reviewAgentMention.messageId))
    .innerJoin(project, eq(project.id, reviewThread.projectId))
    .where(
      and(
        eq(reviewAgentMention.userId, userId),
        eq(reviewAgentMention.handle, handle),
        isNull(reviewThread.resolvedAt),
        isNull(project.deletedAt),
        extra,
      ),
    )
    .orderBy(
      ...(order === "newest"
        ? [desc(reviewAgentMention.createdAt), desc(reviewAgentMention.id)]
        : [asc(reviewAgentMention.createdAt), asc(reviewAgentMention.id)]),
    );
  return limit === undefined ? await query : await query.limit(limit);
}

/** Rows as the agent reads them, leaving out projects where the person may no longer mention. */
async function toMentions(userId: string, rows: MentionRow[]): Promise<AgentMention[]> {
  if (rows.length === 0) return [];
  const author = (await signatureFor(userId)) ?? "";
  // A role taken away since the mention leaves it out, as it would the built-in agent's.
  const projects = new Map<string, Project>();
  for (const row of rows) projects.set(row.project.id, row.project);
  const allowed = new Set<string>();
  const versions = new Map<string, number | null>();
  for (const target of projects.values()) {
    if (!canMention(await roleInProject(userId, target))) continue;
    allowed.add(target.id);
    versions.set(target.id, await answeredVersion(target));
  }
  return rows
    .filter((row) => allowed.has(row.project.id))
    .map((row) => ({
      id: row.mention.id,
      project: row.project.slug,
      projectName: row.project.name,
      thread: row.thread.number,
      version: versions.get(row.project.id) ?? null,
      message: row.message.body,
      author,
      mentionedAt: row.mention.createdAt,
    }));
}

/** The number of the version a reply lands on: the draft, else the published one. */
export async function answeredVersion(target: Project): Promise<number | null> {
  const draft = await findDraft(target.id);
  if (draft) return draft.version;
  if (target.activePublicationId === null) return null;
  const [live] = await getDb()
    .select({ version: publication.version })
    .from(publication)
    .where(eq(publication.id, target.activePublicationId))
    .limit(1);
  return live?.version ?? null;
}
