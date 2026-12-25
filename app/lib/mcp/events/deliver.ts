// Pushing a mention to the agents that subscribed to it. A subscription
// receives only while it is fresh, verified and its OAuth client still holds a live grant
// from the person: revoking the connection ends delivery without touching the row.
// Delivery runs in this process with a short retry ladder; a mention the agent could not
// take this way is still waiting for it in list_mentions.

import { randomUUID } from "node:crypto";

import { and, eq, gt, isNotNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { agentEventSubscription } from "@/lib/db/schema";
import { logQuietly } from "@/lib/logger";
import { hasLiveGrant } from "@/lib/review/agent-handles";
import { openText } from "@/lib/sealed";
import type { AgentMention } from "@/lib/review/agent-mentions";

import { sendWebhook, type SendWebhook, type WebhookResult } from "./webhook";

/** The one event Birta emits: a person called their own agent into a thread. */
export const MENTION_EVENT = "thread.mention";

// Delays before each attempt: at once, then three retries over about twelve minutes.
const ATTEMPT_DELAYS_MS = [0, 30_000, 120_000, 600_000];

/** How delivery reaches the outside world; tests replace both. */
export interface WebhookTransport {
  send: SendWebhook;
  wait: (ms: number) => Promise<void>;
}

const REAL: WebhookTransport = {
  send: sendWebhook,
  wait: async (ms) => await new Promise((resolve) => setTimeout(resolve, ms)),
};
let transport: WebhookTransport = REAL;

/** Swap the transport for a test; undefined restores the real one. */
export function setTestWebhooks(next: WebhookTransport | undefined): void {
  transport = next ?? REAL;
}

/** The transport in effect, for the subscription handshake. */
export function webhookTransport(): WebhookTransport {
  return transport;
}

/** The event payload as the extension's `data`. */
export function mentionData(mention: AgentMention): Record<string, string | number | null> {
  return {
    project: mention.project,
    projectName: mention.projectName,
    thread: mention.thread,
    version: mention.version,
    message: mention.message,
    author: mention.author,
    mentionedAt: mention.mentionedAt.toISOString(),
  };
}

/** Send one mention to every live subscription of the person's agent under that short name. */
export async function deliverMention(userId: string, handle: string, mention: AgentMention): Promise<number> {
  const now = new Date();
  const subscriptions = await getDb()
    .select()
    .from(agentEventSubscription)
    .where(
      and(
        eq(agentEventSubscription.userId, userId),
        eq(agentEventSubscription.handle, handle),
        eq(agentEventSubscription.name, MENTION_EVENT),
        gt(agentEventSubscription.refreshBefore, now),
        isNotNull(agentEventSubscription.verifiedAt),
      ),
    );
  let sent = 0;
  await Promise.all(
    subscriptions.map(async (subscription) => {
      if (!(await hasLiveGrant(userId, subscription.clientId))) return;
      // Unreadable only if the app secret changed: the agent re-subscribes within a day.
      const secret = openText("webhook-cipher", subscription.secret);
      if (secret === null) {
        logQuietly("warn", "mcp.event_secret_unreadable", { subscription: subscription.id });
        return;
      }
      const body = JSON.stringify({
        eventId: mention.id,
        name: MENTION_EVENT,
        timestamp: now.toISOString(),
        data: mentionData(mention),
        cursor: null,
      });
      const result = await withRetries({
        url: subscription.url,
        secret,
        subscriptionId: subscription.id,
        // One id for all attempts, so the agent can drop a duplicate.
        webhookId: `msg_${randomUUID()}`,
        body,
      });
      try {
        await getDb()
          .update(agentEventSubscription)
          .set(result.ok ? { lastDeliveryAt: new Date(), lastError: null } : { lastError: result.error })
          .where(eq(agentEventSubscription.id, subscription.id));
      } catch (error: unknown) {
        // The delivery already happened; a lost status line must not hide the others.
        logQuietly("warn", "mcp.event_status_not_saved", {
          subscription: subscription.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      if (result.ok) sent += 1;
      else logQuietly("warn", "mcp.event_delivery_failed", { subscription: subscription.id, error: result.error });
    }),
  );
  return sent;
}

/** POST with the retry ladder; 410 (gone) and 413 (too large) are final. */
async function withRetries(post: Parameters<SendWebhook>[0]): Promise<WebhookResult> {
  let last: WebhookResult = { ok: false, status: null, error: "connection_refused" };
  for (const delay of ATTEMPT_DELAYS_MS) {
    if (delay > 0) await transport.wait(delay);
    last = await transport.send(post);
    if (last.ok || last.status === 410 || last.status === 413) return last;
  }
  return last;
}
