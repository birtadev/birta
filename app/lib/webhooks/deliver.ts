// When a webhook is called and what is kept about the call.
//
// Delivery runs in the process that took the message or the lead, after the write and
// outside the request: one attempt, nothing stored to send later. A call the address
// refused leaves a mark on the webhook's row and is otherwise gone — there is no
// second attempt. Whether the owner may still read the project is asked at the moment of
// the event, so access taken away stops the calls with no cleanup of its own.

import { and, eq, inArray, isNull } from "drizzle-orm";

import { isBanned } from "@/lib/admin/state";
import { getCompanyConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { accountWebhook, projectAccess, reviewThread } from "@/lib/db/schema";
import { readLead } from "@/lib/leads/received";
import { errorMessage, logQuietly } from "@/lib/logger";
import type { WebhookResult } from "@/lib/mcp/events/webhook";
import { leadUrl, projectUrl, threadUrl } from "@/lib/notifications/links";
import { liveProject } from "@/lib/notifications/recipients";
import { roleInProject, storedRole } from "@/lib/projects/access";
import { signatureFor } from "@/lib/projects/authors";
import type { Project } from "@/lib/projects/repo";
import { canEditContent, canMention } from "@/lib/projects/roles";
import { connectedAgents } from "@/lib/review/agent-handles";
import { answeredVersion, mentionedHandles } from "@/lib/review/agent-mentions";
import type { ReviewViewer } from "@/lib/review/viewer";
import { openText } from "@/lib/sealed";

import { leadBody, messageBody, testBody, type ProjectPart } from "./payload";
import { sendCall } from "./send";
import type { WebhookRow } from "./store";

// Calls still in the air. Production never reads it; a test waits on it instead of
// guessing how long a detached call takes.
const pending = new Set<Promise<unknown>>();

/** Wait until every call started so far has finished. */
export async function settleWebhooks(): Promise<void> {
  while (pending.size > 0) await Promise.allSettled([...pending]);
}

/** Run delivery detached: the write that caused it has already answered. */
function detach(what: string, run: () => Promise<unknown>): void {
  const work = run().catch((error: unknown) => {
    logQuietly("error", "webhooks.delivery_failed", { what, error: errorMessage(error) });
  });
  pending.add(work);
  void work.finally(() => pending.delete(work));
}

function projectPart(target: Project): ProjectPart {
  return { slug: target.slug, name: target.name, url: projectUrl(target.slug) };
}

/** Call one webhook and keep the outcome on its row. */
async function call(row: WebhookRow, body: string): Promise<void> {
  let result: WebhookResult;
  try {
    result = await sendCall({ url: row.url, key: openText("account-webhook-cipher", row.key), body });
  } catch (error: unknown) {
    result = { ok: false, status: null, error: "connection_refused" };
  }
  await getDb()
    .update(accountWebhook)
    .set({ lastDeliveryAt: new Date(), lastError: result.ok ? null : result.error })
    .where(eq(accountWebhook.id, row.id));
  if (!result.ok) {
    // The address is the owner's secret-bearing URL; the log names the row only.
    logQuietly("warn", "webhooks.call_refused", { webhook: row.id, status: result.status, error: result.error });
  }
}

async function callAll(rows: WebhookRow[], body: string): Promise<number> {
  await Promise.all(rows.map(async (row) => await call(row, body)));
  return rows.length;
}

/** Whether this webhook wants a message that calls these of its owner's agents. */
function wantsMessage(row: WebhookRow, called: string[]): boolean {
  if (row.messageMode === "all") return true;
  if (called.length === 0) return false;
  return row.agentScope !== "selected" || called.some((handle) => row.handles.includes(handle));
}

/**
 * Call the author's webhooks for a message they just wrote. Only a person who is the
 * project's owner or a member has webhooks that reach it; guests, people who came
 * by link, and agents writing on anyone's behalf never get here or pass through.
 * Returns how many webhooks were called.
 */
export async function deliverOwnMessage(
  viewer: ReviewViewer,
  threadId: string,
  message: { id: string; body: string },
): Promise<number> {
  if (viewer.kind !== "member") return 0;
  // A blocked account reads nothing in the product, so nothing is sent on its behalf.
  if (await isBanned(viewer.userId)) return 0;
  const db = getDb();
  const rows = await db
    .select()
    .from(accountWebhook)
    .where(
      and(
        eq(accountWebhook.userId, viewer.userId),
        eq(accountWebhook.enabled, true),
        eq(accountWebhook.onMessage, true),
      ),
    );
  if (rows.length === 0) return 0;
  const [thread] = await db.select().from(reviewThread).where(eq(reviewThread.id, threadId)).limit(1);
  if (!thread) return 0;
  const target = await liveProject(thread.projectId);
  if (!target) return 0;
  // Asked again rather than taken from the viewer: the carrier that wrote the message
  // may be older than a change of access.
  const role = await roleInProject(viewer.userId, target);
  if (role === null) return 0;

  let called: string[] = [];
  if (canMention(role)) {
    const named = mentionedHandles(message.body);
    if (named.size > 0) {
      const agents = await connectedAgents(viewer.userId);
      called = agents.map((agent) => agent.handle).filter((handle) => named.has(handle));
    }
  }
  const wanted = rows.filter((row) => wantsMessage(row, called));
  if (wanted.length === 0) return 0;

  const [author, url, version] = await Promise.all([
    signatureFor(viewer.userId),
    threadUrl(target, thread.soughtPage, thread.number),
    answeredVersion(target),
  ]);
  const body = messageBody(
    {
      project: projectPart(target),
      thread: { number: thread.number, label: thread.soughtLabel, page: thread.soughtPage, url },
      version,
      message: { id: message.id, text: message.body, author: author ?? "" },
      mentions: called,
    },
    new Date(),
  );
  return await callAll(wanted, body);
}

/** Start {@link deliverOwnMessage} without making the author wait for it. */
export function noteOwnMessage(
  viewer: ReviewViewer,
  threadId: string,
  message: { id: string; body: string },
): void {
  if (viewer.kind !== "member") return;
  detach("message", async () => await deliverOwnMessage(viewer, threadId, message));
}

/**
 * Call the webhooks that follow leads of this project: the owner's and those of members
 * who may edit — the same people who read leads in the panel. Returns how many
 * webhooks were called.
 */
export async function deliverLead(projectId: string, leadId: string): Promise<number> {
  const target = await liveProject(projectId);
  if (!target) return 0;
  const db = getDb();
  const members = await db
    .select({ userId: projectAccess.userId, role: projectAccess.role })
    .from(projectAccess)
    .where(and(eq(projectAccess.projectId, projectId), isNull(projectAccess.revokedAt)));
  const readers = [
    target.userId,
    ...members.filter((member) => canEditContent(storedRole(member.role))).map((member) => member.userId),
  ];
  const rows = await db
    .select()
    .from(accountWebhook)
    .where(
      and(
        inArray(accountWebhook.userId, readers),
        eq(accountWebhook.enabled, true),
        eq(accountWebhook.onLead, true),
      ),
    );
  if (rows.length === 0) return 0;
  // A blocked account reads nothing in the product, so nothing is sent on its behalf.
  const owners = [...new Set(rows.map((row) => row.userId))];
  const banned = new Set<string>();
  for (const userId of owners) {
    if (await isBanned(userId)) banned.add(userId);
  }
  const wanted = rows.filter((row) => !banned.has(row.userId));
  if (wanted.length === 0) return 0;
  // Read the way every reader gets it.
  const lead = await readLead({ id: target.id, userId: target.userId }, leadId);
  if (!lead) return 0;
  const body = leadBody(
    { project: projectPart(target), lead, url: leadUrl(target.slug, lead.id) },
    new Date(),
  );
  return await callAll(wanted, body);
}

/** Start {@link deliverLead} without making the site's visitor wait for it. */
export function noteLead(projectId: string, leadId: string): void {
  detach("lead", async () => await deliverLead(projectId, leadId));
}

/** "Send test": one call to an address as typed, answered at once. Marks nothing. */
export async function sendTest(url: string, key: string | null): Promise<WebhookResult> {
  try {
    return await sendCall({ url, key, body: testBody(new Date(), getCompanyConfig().COMPANY_PRODUCT_NAME) });
  } catch (error: unknown) {
    logQuietly("warn", "webhooks.test_failed", { error: errorMessage(error) });
    return { ok: false, status: null, error: "connection_refused" };
  }
}
