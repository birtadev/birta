// Reading review threads. Every surface — the widget on a version
// address, the version history and the agent's read tool — goes through here, so "a
// thread belongs to its project" is enforced in one place: each lookup takes the
// project id as well as the thread id, and a thread of another project simply does
// not resolve.
//
// What a thread says is the project's; where its pin sits is per version
// (review_placement). The writes live in lib/review/writes.ts, and how a place is
// found or carried along an edit in lib/review/relocate.ts.

import { and, asc, count, eq, inArray, isNull, type SQL } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { publication, reviewMessage, reviewPlacement, reviewThread, user } from "@/lib/db/schema";
import { accountSignature } from "@/lib/projects/authors";

import type { ElementChange } from "./change";
import type { MessageAuthor } from "./viewer";

export type ReviewThreadRow = typeof reviewThread.$inferSelect;
export type ReviewMessageRow = typeof reviewMessage.$inferSelect;

/** The three people a message can be signed by. */
export type AuthorKind = "account" | "guest" | "agent";

/** One message as every reader sees it: the body plus who signed it, where and when. */
export interface ReviewMessage extends MessageAuthor {
  id: string;
  kind: AuthorKind;
  // The account's name, or its email when no name is set; the
  // nickname issued to a guest; or, for an agent, the signature of the
  // person its connection acts for, fixed when it wrote.
  author: string;
  guest: boolean;
  agent: boolean;
  // The tool an agent connected through, as it named itself; null when it gave no
  // name, and the reader's language supplies the word.
  agentName: string | null;
  // The number of the version the message was left on.
  version: number;
  body: string;
  // The element change the remark carries; only ever on a first message.
  change: ElementChange | null;
  // The version an agent's answer offers to open, or null.
  action: MessageAction | null;
  // What only the author reads under their message; the reader decides who sees it.
  notice: string | null;
  createdAt: Date;
  editedAt: Date | null;
}

/** The version an agent's answer points at: its number and the token of its address. */
export interface MessageAction {
  version: number;
  token: string;
}

/** Where a pin sits: the page, how the element is found on it, and what it is called. */
export interface ThreadPlace {
  page: string;
  selector: string;
  label: string;
}

/** A thread with its messages in reading order — the pin and what it says. */
export interface ReviewThread {
  id: string;
  number: number;
  // Where the pin sits on the version being read, or null when the thread has no
  // place there — the element is not on it, or its place is not known yet.
  place: ThreadPlace | null;
  // The element the thread is looking for: what an unplaced thread is
  // listed under, and what titles it.
  sought: ThreadPlace;
  // Left on a markdown document page: the document and the block as it was written
  // when the thread was opened; null for any other page.
  document: ThreadDocument | null;
  resolvedAt: Date | null;
  createdAt: Date;
  messages: ReviewMessage[];
}

/** A thread's markdown document and its block's source text when the thread was opened. */
export interface ThreadDocument {
  path: string;
  block: string;
}

/** The document pair out of its two columns — both or nothing. */
export function documentOf(path: string | null, block: string | null): ThreadDocument | null {
  return path === null || block === null ? null : { path, block };
}

// Shown where a message has no author left to name. Empty rather than a sentence: the
// widget draws it as a signature, and there is no language to write one in here.
const NO_SIGNATURE = "";

/** Narrow a stored author kind; anything else is an account, the column's default. */
export function authorKindOf(value: string): AuthorKind {
  return value === "guest" || value === "agent" ? value : "account";
}

/** What a joined message row carries about whoever wrote it. */
interface JoinedMessage {
  message: ReviewMessageRow;
  name: string | null;
  email: string | null;
  // The version the action names, joined in by the readers that draw it.
  action?: { version: number | null; token: string | null } | null;
}

/**
 * How one message is signed. A guest's nickname and an agent's signature are fixed at
 * the moment of writing; an account's signature is
 * resolved on every read, so renaming an account re-signs its remarks. A guest who
 * later signs in stays signed under the name their remarks already carry.
 *
 * An account with no name set is signed with its EMAIL — that is the rule. On a project
 * whose versions open by link, this signature is read by anonymous guests and by
 * whatever scripts the published page carries; the setting that decides it is the
 * project's own, and its own block says the versions open to anyone.
 */
function signatureOf(row: JoinedMessage): string {
  if (authorKindOf(row.message.authorKind) !== "account") {
    return row.message.signature ?? NO_SIGNATURE;
  }
  if (row.email !== null) return accountSignature(row.name, row.email);
  // The account did not join. Its reference cascades, so this is not a state the
  // product can reach — but the id must not stand in for the name: it would be shown
  // on a page that shares an origin with the site's own scripts.
  return NO_SIGNATURE;
}

/** The action of a message whose version is still there, or null. */
function actionOf(row: JoinedMessage): MessageAction | null {
  const version = row.action?.version ?? null;
  const token = row.action?.token ?? null;
  return version === null || token === null ? null : { version, token };
}

/** One stored message in the shape every reader gets. */
export function toReviewMessage(row: JoinedMessage): ReviewMessage {
  const kind = authorKindOf(row.message.authorKind);
  return {
    id: row.message.id,
    authorId: row.message.authorId,
    guestId: row.message.guestId,
    kind,
    author: signatureOf(row),
    guest: kind === "guest",
    agent: kind === "agent",
    agentName: row.message.agentName,
    version: row.message.leftOnVersion,
    body: row.message.body,
    change: row.message.change ?? null,
    action: actionOf(row),
    notice: row.message.notice,
    createdAt: row.message.createdAt,
    editedAt: row.message.editedAt,
  };
}

/** Messages of these threads, in reading order, grouped by thread. */
async function messagesOf(threadIds: string[]): Promise<Map<string, ReviewMessage[]>> {
  const byThread = new Map<string, ReviewMessage[]>();
  if (threadIds.length === 0) return byThread;
  // LEFT: a guest's message has no account to join, and an inner join would drop it.
  const rows = await getDb()
    .select({
      message: reviewMessage,
      name: user.name,
      email: user.email,
      action: { version: publication.version, token: publication.token },
    })
    .from(reviewMessage)
    .leftJoin(user, eq(reviewMessage.authorId, user.id))
    .leftJoin(publication, eq(reviewMessage.actionPublicationId, publication.id))
    .where(inArray(reviewMessage.threadId, threadIds))
    .orderBy(asc(reviewMessage.seq));
  for (const row of rows) {
    const list = byThread.get(row.message.threadId) ?? [];
    list.push(toReviewMessage(row));
    byThread.set(row.message.threadId, list);
  }
  return byThread;
}

/** The place a stored placement row says, or null for "not on this version". */
function placeOf(row: typeof reviewPlacement.$inferSelect | null): ThreadPlace | null {
  if (row === null || !row.placed) return null;
  return { page: row.page ?? "", selector: row.selector ?? "", label: row.label ?? "" };
}

/** The element a thread row is looking for. */
export function soughtOf(thread: ReviewThreadRow): ThreadPlace {
  return { page: thread.soughtPage, selector: thread.soughtSelector, label: thread.soughtLabel };
}

/**
 * Every thread of a project, oldest first, each with its messages and its place on
 * one version — all of them, whatever page they sit on: the list of all threads is the
 * project's, and so is what the agent is told.
 */
export async function listThreads(projectId: string, publicationId: string): Promise<ReviewThread[]> {
  const rows = await getDb()
    .select({ thread: reviewThread, placement: reviewPlacement })
    .from(reviewThread)
    .leftJoin(
      reviewPlacement,
      and(
        eq(reviewPlacement.threadId, reviewThread.id),
        eq(reviewPlacement.publicationId, publicationId),
      ),
    )
    .where(eq(reviewThread.projectId, projectId))
    .orderBy(asc(reviewThread.number));
  if (rows.length === 0) return [];
  const byThread = await messagesOf(rows.map((r) => r.thread.id));
  return rows.map(({ thread, placement }) => ({
    id: thread.id,
    number: thread.number,
    place: placeOf(placement),
    sought: soughtOf(thread),
    document: documentOf(thread.docPath, thread.docBlock),
    resolvedAt: thread.resolvedAt,
    createdAt: thread.createdAt,
    messages: byThread.get(thread.id) ?? [],
  }));
}

/**
 * How many threads of a project are still open — the bubble's number and the one in
 * the version history's header. Threads with no place count like any other.
 */
export async function openThreadCount(projectId: string): Promise<number> {
  const [row] = await getDb()
    .select({ total: count() })
    .from(reviewThread)
    .where(and(eq(reviewThread.projectId, projectId), isNull(reviewThread.resolvedAt)));
  return row?.total ?? 0;
}

/**
 * Messages of a project, which is what its cap counts — people's, guests' and agents',
 * left on any of its versions.
 */
export async function messageCount(projectId: string): Promise<number> {
  const [row] = await getDb()
    .select({ total: count() })
    .from(reviewMessage)
    .innerJoin(reviewThread, eq(reviewMessage.threadId, reviewThread.id))
    .where(eq(reviewThread.projectId, projectId));
  return row?.total ?? 0;
}

/**
 * The language stored on one account, or null when the id belongs to nobody (or to
 * an account that has not signed in since the column existed). Read here rather than
 * through the panel's session helper: the widget answers on the version's own host,
 * where the panel session cookie is unreachable by construction — the
 * viewer is known from the review cookie, not from a session.
 */
export async function viewerLocale(viewerId: string): Promise<string | null> {
  const [account] = await getDb()
    .select({ locale: user.locale })
    .from(user)
    .where(eq(user.id, viewerId))
    .limit(1);
  return account?.locale ?? null;
}

/** The predicate every write on a thread shares: this thread, of this project. */
export function threadInProject(projectId: string, threadId: string): SQL | undefined {
  return and(eq(reviewThread.id, threadId), eq(reviewThread.projectId, projectId));
}

/** A thread of THIS project, or null — the scoping every mutation starts from. */
export async function findThread(projectId: string, threadId: string): Promise<ReviewThreadRow | null> {
  const [row] = await getDb()
    .select()
    .from(reviewThread)
    .where(threadInProject(projectId, threadId))
    .limit(1);
  return row ?? null;
}

/** A thread of this project by its number — how the agent names one. */
export async function findThreadByNumber(
  projectId: string,
  number: number,
): Promise<ReviewThreadRow | null> {
  const [row] = await getDb()
    .select()
    .from(reviewThread)
    .where(and(eq(reviewThread.projectId, projectId), eq(reviewThread.number, number)))
    .limit(1);
  return row ?? null;
}

/** A message together with the thread it belongs to, scoped to one project. */
export async function findMessage(
  projectId: string,
  messageId: string,
): Promise<{ message: ReviewMessageRow; thread: ReviewThreadRow } | null> {
  const [row] = await getDb()
    .select({ message: reviewMessage, thread: reviewThread })
    .from(reviewMessage)
    .innerJoin(reviewThread, eq(reviewMessage.threadId, reviewThread.id))
    .where(and(eq(reviewMessage.id, messageId), eq(reviewThread.projectId, projectId)))
    .limit(1);
  return row ?? null;
}

/** The oldest message of a thread — the remark itself, whose deletion ends the thread. */
export async function firstMessageId(threadId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ id: reviewMessage.id })
    .from(reviewMessage)
    .where(eq(reviewMessage.threadId, threadId))
    .orderBy(asc(reviewMessage.seq))
    .limit(1);
  return row?.id ?? null;
}
