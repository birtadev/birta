// The agent's write into a review thread, which the online MCP tool
// calls in process. Access to the project is the caller's check, by the rules of
// project sharing; everything after it is decided here.
//
// The agent works on the draft, or on the version on the project address when there
// is no draft — both are actual versions, so the write is never on a closed one.
// Every change of state comes with its message, in one transaction: the person
// reading the thread always sees why it changed.

import type { ThreadReplyOutcome, ThreadStateChange } from "@/lib/publish";
import { and, eq } from "drizzle-orm";

import { getReviewConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { reviewMessage, reviewThread } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import { enqueueRemark } from "@/lib/notifications/queue";
import { activeVersion, findDraft, type Project } from "@/lib/projects/repo";

import { checkLength } from "./api-shapes";
import { messageCount } from "./repo";
import { applyResolved, insertMessage, lockThread } from "./writes";

/** What the transaction came to: a stored message to queue, or a refusal. */
type Written = { messageId: string | null; outcome: ThreadReplyOutcome };

/** One reply_to_thread call, as its caller hands it over. */
export interface AgentReply {
  // The person the connection acts for: the message is signed with them, and they
  // alone may delete it later.
  userId: string;
  // The tool the agent connected through, as it named itself; null when it did not.
  agentName: string | null;
  thread: number;
  message: string;
  state: ThreadStateChange;
  // The version the message offers to open: the draft a mention's
  // answer made its edit in. Only the mention queue sets it.
  actionPublicationId?: string | null;
}

/**
 * Write the agent's message into a thread of the project, changing the state if asked.
 * The message is marked with the version the agent works on.
 */
export async function replyToThread(project: Project, reply: AgentReply): Promise<ThreadReplyOutcome> {
  const limits = getReviewConfig();
  const target = (await findDraft(project.id)) ?? (await activeVersion(project));
  if (!target) return { kind: "not-found", version: null, thread: reply.thread };

  const body = reply.message.replaceAll("\u0000", "").trim();
  const invalid = checkLength(body, limits.REVIEW_COMMENT_MAX_LENGTH);
  if (invalid) {
    return {
      kind: "invalid",
      problem: invalid === "empty" ? "empty" : "too-long",
      maxLength: limits.REVIEW_COMMENT_MAX_LENGTH,
    };
  }
  // Checked before the thread is, and closing needs a message too, so a full project
  // refuses the close as well.
  if ((await messageCount(project.id)) >= limits.REVIEW_MAX_COMMENTS_PER_PROJECT) {
    return { kind: "full", version: target.version, limit: limits.REVIEW_MAX_COMMENTS_PER_PROJECT };
  }

  const version = target.version;
  let written: Written;
  try {
    written = await getDb().transaction(async (tx): Promise<Written> => {
      const thread = await lockThread(
        tx,
        and(eq(reviewThread.projectId, project.id), eq(reviewThread.number, reply.thread)),
      );
      if (!thread) {
        return { messageId: null, outcome: { kind: "not-found", version, thread: reply.thread } };
      }
      const resolved = thread.resolvedAt !== null;
      // The same call twice must not leave two reports: the second finds
      // the thread already where the first put it, and is refused.
      if ((reply.state === "resolved" && resolved) || (reply.state === "open" && !resolved)) {
        return {
          messageId: null,
          outcome: { kind: "wrong-state", version, thread: reply.thread, state: reply.state },
        };
      }
      const author = { authorId: reply.userId, guestId: null, agent: { name: reply.agentName } };
      const row = await insertMessage(tx, thread.id, version, author, body, null);
      if (reply.actionPublicationId) {
        await tx
          .update(reviewMessage)
          .set({ actionPublicationId: reply.actionPublicationId })
          .where(eq(reviewMessage.id, row.id));
      }
      if (reply.state !== null) {
        await applyResolved(tx, thread, reply.userId, reply.state === "resolved");
      }
      const now = reply.state === null ? (resolved ? "resolved" : "open") : reply.state;
      return {
        messageId: row.id,
        outcome: {
          kind: "replied",
          version,
          thread: reply.thread,
          state: now,
          changed: reply.state !== null,
        },
      };
    });
  } catch (e: unknown) {
    logger.error("review.agent_reply_failed", {
      projectId: project.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return { kind: "failed" };
  }
  if (written.messageId === null) return written.outcome;
  // The agent's message is an ordinary message of the thread for the digest, so it goes
  // into the same queue a reviewer's reply does.
  await enqueueRemark(project.id, written.messageId);
  return written.outcome;
}
