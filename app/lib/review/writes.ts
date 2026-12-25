// Writing review threads. A thread is the project's, so every
// write lands once and is read the same on every version — there is nothing to repeat
// anywhere else.
//
// Whether the version the write comes from still takes writes — whether it is actual — is
// the caller's check: the widget's handler and the agent's operation refuse a closed
// version before they get here.

import { randomUUID } from "node:crypto";

import { and, eq, sql, type SQL } from "drizzle-orm";

import type { Db } from "@/lib/db";
import { getDb } from "@/lib/db";
import { project, reviewGuest, reviewMessage, reviewPlacement, reviewThread, user } from "@/lib/db/schema";
import { accountSignature } from "@/lib/projects/authors";

import {
  threadInProject,
  toReviewMessage,
  type ReviewMessage,
  type ReviewMessageRow,
  type ReviewThread,
  type ReviewThreadRow,
  type ThreadDocument,
} from "./repo";
import type { ElementChange } from "./change";
import type { MessageAuthor } from "./viewer";

/** The transaction a write runs in. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Who a new message is written by: the viewer's two ids, plus — for an agent — the
 * tool it connected through. An agent's message carries the account it acts for in
 * authorId.
 */
export type WriteAuthor = MessageAuthor & { agent?: { name: string | null } };

/**
 * The version a write is made from: its project, which the thread belongs to, and the
 * number a new message is marked with.
 */
export interface WriteScope {
  projectId: string;
  publicationId: string;
  version: number;
}

export interface NewThread {
  page: string;
  selector: string;
  label: string;
  // Only on a markdown document page; absent elsewhere.
  document?: ThreadDocument | null;
  body: string;
  // What the remark asks the element to become; absent when it asks in words only.
  change?: ElementChange | null;
}

/** The signature fixed on a message at the moment it is written, for the two kinds that keep one. */
async function frozenSignature(tx: Tx, author: WriteAuthor): Promise<string | null> {
  if (author.guestId !== null) {
    const [guest] = await tx
      .select({ nickname: reviewGuest.nickname })
      .from(reviewGuest)
      .where(eq(reviewGuest.id, author.guestId))
      .limit(1);
    return guest?.nickname ?? "";
  }
  if (author.agent === undefined) return null;
  const [account] = await tx
    .select({ name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, author.authorId ?? ""))
    .limit(1);
  return account ? accountSignature(account.name, account.email) : "";
}

/** Insert one message on a thread, marked with the version it was left on. */
export async function insertMessage(
  tx: Tx,
  threadId: string,
  version: number,
  author: WriteAuthor,
  body: string,
  change: ElementChange | null,
): Promise<ReviewMessageRow> {
  const kind = author.guestId !== null ? "guest" : author.agent ? "agent" : "account";
  const [row] = await tx
    .insert(reviewMessage)
    .values({
      id: randomUUID(),
      threadId,
      authorId: author.authorId,
      guestId: author.guestId,
      authorKind: kind,
      signature: await frozenSignature(tx, author),
      agentName: author.agent?.name ?? null,
      leftOnVersion: version,
      body,
      change,
    })
    .returning();
  if (!row) throw new Error("Message insert returned no row");
  return row;
}

/** A message just written, in the shape the list reads — the account's signature joined in. */
export async function readBack(tx: Tx, row: ReviewMessageRow): Promise<ReviewMessage> {
  if (row.authorKind !== "account" || row.authorId === null) {
    return toReviewMessage({ message: row, name: null, email: null });
  }
  const [account] = await tx
    .select({ name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, row.authorId))
    .limit(1);
  return toReviewMessage({ message: row, name: account?.name ?? null, email: account?.email ?? null });
}

/**
 * Open a thread on an element with its first remark. The number comes from the
 * project's counter, so it is never handed out twice in the project;
 * the element is both the thread's place on this version and what it is looked for
 * by everywhere else.
 */
export async function createThread(
  scope: WriteScope,
  author: WriteAuthor,
  fields: NewThread,
): Promise<ReviewThread> {
  const place = { page: fields.page, selector: fields.selector, label: fields.label };
  const { thread, first } = await getDb().transaction(async (tx) => {
    const [counter] = await tx
      .update(project)
      .set({ reviewThreadSeq: sql`${project.reviewThreadSeq} + 1` })
      .where(eq(project.id, scope.projectId))
      .returning({ number: project.reviewThreadSeq });
    if (!counter) throw new Error("Thread counter update matched no project");
    const [row] = await tx
      .insert(reviewThread)
      .values({
        id: randomUUID(),
        projectId: scope.projectId,
        number: counter.number,
        soughtPage: place.page,
        soughtSelector: place.selector,
        soughtLabel: place.label,
        docPath: fields.document?.path ?? null,
        docBlock: fields.document?.block ?? null,
      })
      .returning();
    if (!row) throw new Error("Thread insert returned no row");
    await tx.insert(reviewPlacement).values({
      threadId: row.id,
      publicationId: scope.publicationId,
      placed: true,
      ...place,
    });
    // One transaction: a thread that committed without its first message would be a
    // pin with nothing behind it, counted as open forever and impossible to delete.
    const message = await insertMessage(tx, row.id, scope.version, author, fields.body, fields.change ?? null);
    return { thread: row, first: await readBack(tx, message) };
  });
  return {
    id: thread.id,
    number: thread.number,
    place,
    sought: place,
    document: fields.document ?? null,
    resolvedAt: null,
    createdAt: thread.createdAt,
    messages: [first],
  };
}

/**
 * A thread of this project, locked. At READ COMMITTED a plain SELECT takes no row
 * lock, so a delete could commit between the check and the write and leave a reply
 * hanging off nothing; the foreign key would refuse it, but as an error rather than
 * as "the thread is gone".
 */
export async function lockThread(tx: Tx, where: SQL | undefined): Promise<ReviewThreadRow | null> {
  const [row] = await tx.select().from(reviewThread).where(where).for("update").limit(1);
  return row ?? null;
}

/** Add a reply to a thread of this project, or null when there is no longer one. */
export async function addMessage(
  scope: WriteScope,
  threadId: string,
  author: WriteAuthor,
  body: string,
): Promise<ReviewMessage | null> {
  return getDb().transaction(async (tx) => {
    const thread = await lockThread(tx, threadInProject(scope.projectId, threadId));
    if (!thread) return null;
    const row = await insertMessage(tx, threadId, scope.version, author, body, null);
    return readBack(tx, row);
  });
}

/** What changing a thread's state came to. */
export type ResolveOutcome = "changed" | "unchanged" | "missing";

/** Stamp a locked thread closed or open. */
export async function applyResolved(
  tx: Tx,
  thread: ReviewThreadRow,
  userId: string,
  resolved: boolean,
): Promise<void> {
  await tx
    .update(reviewThread)
    .set(resolved ? { resolvedAt: sql`now()`, resolvedBy: userId } : { resolvedAt: null, resolvedBy: null })
    .where(eq(reviewThread.id, thread.id));
}

/**
 * Mark a thread closed or reopen it; reopening clears who closed it. The state is the
 * project's, so it reads the same on every version.
 *
 * "Unchanged" is its own answer, because the two callers read it differently: a
 * person who marks resolved a thread the agent already closed got what they wanted,
 * while an agent doing the same is refused. Whichever came first wins.
 */
export async function setThreadResolved(
  projectId: string,
  threadId: string,
  userId: string,
  resolved: boolean,
): Promise<ResolveOutcome> {
  return getDb().transaction(async (tx) => {
    const thread = await lockThread(tx, threadInProject(projectId, threadId));
    if (!thread) return "missing";
    if ((thread.resolvedAt !== null) === resolved) return "unchanged";
    await applyResolved(tx, thread, userId, resolved);
    return "changed";
  });
}

/**
 * The project a message belongs to, as part of the write itself: a caller that reached
 * these with an id alone would otherwise reach any message in the system.
 */
function messageInProject(projectId: string): SQL {
  return sql`exists (select 1 from ${reviewThread} where ${reviewThread.id} = ${reviewMessage.threadId} and ${reviewThread.projectId} = ${projectId})`;
}

/** Rewrite a message's body and report the stamp the row was actually given. */
export async function editMessage(projectId: string, messageId: string, body: string): Promise<Date | null> {
  const [row] = await getDb()
    .update(reviewMessage)
    .set({ body, editedAt: sql`now()` })
    .where(and(eq(reviewMessage.id, messageId), messageInProject(projectId)))
    .returning({ editedAt: reviewMessage.editedAt });
  return row?.editedAt ?? null;
}

/** Drop one reply, leaving the thread standing. */
export async function deleteMessage(projectId: string, messageId: string): Promise<void> {
  await getDb()
    .delete(reviewMessage)
    .where(and(eq(reviewMessage.id, messageId), messageInProject(projectId)));
}

/**
 * End a thread: it goes from every version at once, with its messages and places. Its
 * number stays spent — the project's counter never goes back.
 */
export async function deleteThread(projectId: string, threadId: string): Promise<void> {
  await getDb().delete(reviewThread).where(threadInProject(projectId, threadId));
}

/**
 * Drop every thread of a deleted project, with its messages and places. A project is
 * deleted softly, so its row never fires the cascade that would otherwise do this.
 */
export async function deleteThreadsForProject(projectId: string): Promise<void> {
  await getDb().delete(reviewThread).where(eq(reviewThread.projectId, projectId));
}
