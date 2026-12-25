// The queue of things that have happened and have not yet left as mail,
// and the digest window derived from it.
//
// There is no window row: the window for a (project, kind) opens at the OLDEST row of
// that kind and closes NOTIFICATION_WINDOW_SECONDS later. That is what makes "the
// first lead opens the window, the ones after it fold in" true without any machine
// having to hold a timer, and what makes the same statement work on several machines
// at once.

import { randomUUID } from "node:crypto";

import { min, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { notificationPending } from "@/lib/db/schema";
import { errorMessage, logQuietly } from "@/lib/logger";

/** Which digest a pending row belongs to. Leads and remarks never share a window. */
export type DigestKind = "lead" | "remark";

/** A pending row as the sweep reads it back. */
export interface PendingRow {
  id: string;
  seq: number;
  kind: DigestKind;
  leadId: string | null;
  messageId: string | null;
}

/** A (project, kind) whose window has run out and is ready to be sent. */
export interface DueWindow {
  projectId: string;
  kind: DigestKind;
}

/**
 * Queue one thing, and never throw at the caller.
 *
 * Both callers are actions that have already succeeded by the time this runs — a
 * visitor's submission was accepted, a remark was written — and neither may turn into
 * a failure because a notification could not be queued. The cost of that failure is
 * one line missing from one digest; the lead, the remark and the feed are untouched.
 */
async function enqueue(
  projectId: string,
  kind: DigestKind,
  subject: { leadId: string } | { messageId: string },
): Promise<void> {
  try {
    await getDb()
      .insert(notificationPending)
      .values({ id: randomUUID(), projectId, kind, ...subject });
  } catch (error: unknown) {
    logQuietly("warn", "notifications.enqueue_failed", {
      project: projectId,
      kind,
      error: errorMessage(error),
    });
  }
}

/** Put a received lead in line for its project's leads digest. */
export async function enqueueLead(projectId: string, leadId: string): Promise<void> {
  await enqueue(projectId, "lead", { leadId });
}

/**
 * Put a review message in line for its project's remarks digest — whoever wrote it.
 *
 * One message, never a thread: a thread carries its history, and queueing that would
 * mail remarks the people with access read days ago.
 *
 * A guest reviewing by link is an author like any other here: the people
 * with access are told what was said on their version, and by whom. Nobody reads their
 * own words back — the digest decides that per recipient.
 */
export async function enqueueRemark(projectId: string, messageId: string): Promise<void> {
  await enqueue(projectId, "remark", { messageId });
}

// The most windows one pass takes on. A pass has a deadline (lib/notifications/
// poller.ts), and a pass that cannot finish inside it is abandoned and repeated — so a
// backlog with no bound here would guarantee that, for ever, with a new abandoned pass
// every few intervals. Bounded, each pass is finite by construction and a backlog
// drains across passes instead: oldest windows first, so nobody waits behind the queue.
export const WINDOWS_PER_PASS = 50;

/**
 * The windows whose time is up: those whose oldest pending row is at least
 * `windowSeconds` old, oldest first. Grouped in SQL rather than walked row by row —
 * one query for the whole installation, however many projects it holds.
 */
export async function dueWindows(windowSeconds: number): Promise<DueWindow[]> {
  const oldest = min(notificationPending.createdAt);
  const rows = await getDb()
    .select({ projectId: notificationPending.projectId, kind: notificationPending.kind })
    .from(notificationPending)
    .groupBy(notificationPending.projectId, notificationPending.kind)
    // The boundary is computed by the database, from the same clock the rows were
    // stamped with: a JS `now` here would compare two machines' notions of the time.
    .having(sql`${oldest} <= now() - make_interval(secs => ${windowSeconds})`)
    // The project and the kind break a tie, so the order is total. Without them two
    // windows opened in the same instant could swap places between passes, and with
    // more of them than one pass takes the same window could be passed over every
    // time — the starvation the bound above exists to prevent.
    .orderBy(sql`${oldest} asc`, notificationPending.projectId, notificationPending.kind)
    .limit(WINDOWS_PER_PASS);
  return rows;
}

// The most a single message describes. Not configuration: it shapes an answer, it
// does not cap what the service accepts — the same rule the leads page and the events
// feed follow. Anything over it stays queued and goes out in the next pass, seconds
// later, rather than being lost: a message naming five hundred leads is unreadable,
// and the query behind it would run past the bind-parameter ceiling.
export const DIGEST_BATCH_MAX = 200;

/**
 * Take up to one message's worth of a window, oldest first.
 *
 * DELETE ... RETURNING is the claim: two machines sweeping at once cannot both get
 * the same row, so a digest is sent exactly once, and the (project, kind) slot is
 * free again in the same statement — a lead arriving a moment later opens a new
 * window rather than waiting for this one to be tidied up.
 *
 * The consequence is accepted: if the send fails after this, the
 * digest is gone rather than repeated. Nothing is lost that matters — the lead, the
 * remark and the feed all instance.
 */
export async function claimWindow(projectId: string, kind: DigestKind): Promise<PendingRow[]> {
  const rows = await getDb()
    .delete(notificationPending)
    .where(
      // The cap lives in a subquery because DELETE takes no LIMIT of its own. Ordered
      // by arrival, so an overflowing window is split into "the first N" and "the
      // rest", not into an arbitrary half.
      sql`${notificationPending.id} in (
        select id from ${notificationPending}
        where ${notificationPending.projectId} = ${projectId}
          and ${notificationPending.kind} = ${kind}
        order by ${notificationPending.seq}
        limit ${DIGEST_BATCH_MAX}
      )`,
    )
    .returning({
      id: notificationPending.id,
      seq: notificationPending.seq,
      kind: notificationPending.kind,
      leadId: notificationPending.leadId,
      messageId: notificationPending.messageId,
    });
  // RETURNING has no order of its own, and the digest reads its subjects in this one:
  // the order things arrived in.
  return [...rows].sort((a, b) => a.seq - b.seq);
}

/** The ids of one claimed batch, in the order they arrived. */
export function subjectIds(rows: PendingRow[], kind: DigestKind): string[] {
  const ids = rows.flatMap((row) => {
    const id = kind === "lead" ? row.leadId : row.messageId;
    return id === null ? [] : [id];
  });
  // The same subject can only be queued once by the paths that write here, but a
  // duplicate must never become the same lead printed twice in one email.
  return [...new Set(ids)];
}
