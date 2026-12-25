// Subscribing an online agent to Birta's MCP events over a webhook (the events
// extension — poll needs no subscription, see poll.ts). The subscription is keyed as the
// extension keys it — principal, callback URL, event name, arguments — so subscribing
// again refreshes the same row. An endpoint is proven once per person and URL by echoing
// a challenge; until then nothing is delivered to it.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { ProtocolError } from "@modelcontextprotocol/server";
import { and, eq, gt, isNotNull, lte } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { agentEventSubscription } from "@/lib/db/schema";
import { createSlidingWindow } from "@/lib/rate-limit";
import { onlineHandle } from "@/lib/review/agent-handles";
import { keyFor } from "@/lib/review/carrier";
import { sealText } from "@/lib/sealed";
import type { McpCaller } from "@/lib/mcp/session";

import { MENTION_EVENT, webhookTransport } from "./deliver";
import { isCallbackUrl, type WebhookError } from "./webhook";

/** The extension's error codes beyond JSON-RPC's own. */
export const EventErrorCode = {
  InvalidParams: -32602,
  NotFound: -32023,
  Forbidden: -32024,
  Unsupported: -32026,
  CallbackEndpointError: -32027,
} as const;

const HOUR_MS = 3_600_000;
// Every handshake is an outbound POST to an address the caller chose, so one person
// gets a bounded number of them an hour; a refresh of a proven URL spends none.
const HANDSHAKES = createSlidingWindow("event-endpoint-handshake");
const HANDSHAKE_WINDOW_SECONDS = 3600;
const HANDSHAKE_MAX = 20;
// The grant: a day at most, so a forgotten subscription dies; an hour at least, so a
// client asking for seconds does not hammer the refresh.
const MAX_TTL_MS = 24 * HOUR_MS;
const MIN_TTL_MS = HOUR_MS;
// whsec_ + base64 of 24–64 random bytes, as the extension requires.
const SECRET = /^whsec_([A-Za-z0-9+/]+={0,2})$/;

/** The event list as `events/list` returns it. */
export function eventList(): { events: Record<string, unknown>[] } {
  return {
    events: [
      {
        name: MENTION_EVENT,
        description:
          "Your person called you into a review thread with @<your short name>. Read the thread, do what that message asks, reply in the thread.",
        delivery: ["webhook", "poll"],
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        payloadSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "Project address (slug)." },
            projectName: { type: "string" },
            thread: { type: "integer", description: "Thread number in the project." },
            version: { type: ["integer", "null"], description: "Version the reply lands on." },
            message: { type: "string", description: "The message that mentioned you." },
            author: { type: "string" },
            mentionedAt: { type: "string", format: "date-time" },
          },
          required: ["project", "thread", "message", "mentionedAt"],
        },
      },
    ],
  };
}

/** What `events/subscribe` received, already shaped by its schema. */
export interface SubscribeParams {
  name: string;
  arguments?: Record<string, unknown> | undefined;
  delivery: { mode: string; url?: string | undefined; secret?: string | undefined };
  ttlMs?: number | null | undefined;
}

/** What `events/subscribe` answers. */
export interface SubscribeResult {
  [key: string]: unknown;
  id: string;
  refreshBefore: string;
  cursor: null;
  truncated: false;
}

/** Throw the extension's error. */
export function fail(code: number, message: string, data?: Record<string, unknown>): never {
  throw new ProtocolError(code, message, data);
}

/** The subscription id: a hash of its key, so the same key always lands on the same row. */
export function subscriptionId(caller: McpCaller, url: string, name: string): string {
  const key = JSON.stringify([caller.userId, caller.clientId, url, name, {}]);
  return `sub_${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

/** The granted lifetime for what the client asked: clamped, never unbounded. */
export function grantedTtl(ttlMs: number | null | undefined): number {
  if (ttlMs === null || ttlMs === undefined) return MAX_TTL_MS;
  return Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, ttlMs));
}

/** Whether a secret has the extension's form and length. */
export function isWebhookSecret(secret: string): boolean {
  const match = SECRET.exec(secret);
  if (!match?.[1]) return false;
  const bytes = Buffer.from(match[1], "base64").length;
  return bytes >= 24 && bytes <= 64;
}

/** Check the event and its arguments; only `thread.mention` without arguments exists. */
export function checkEvent(name: string, args: Record<string, unknown> | undefined): void {
  if (name !== MENTION_EVENT) fail(EventErrorCode.NotFound, `Unknown event: ${name}`);
  if (args !== undefined && Object.keys(args).length > 0) {
    fail(EventErrorCode.InvalidParams, `${MENTION_EVENT} takes no arguments`);
  }
}

/** Subscribe the caller's agent, proving the endpoint first when the URL is new. */
export async function subscribe(caller: McpCaller, params: SubscribeParams): Promise<SubscribeResult> {
  checkEvent(params.name, params.arguments);
  const { delivery } = params;
  if (delivery.mode !== "webhook") fail(EventErrorCode.Unsupported, `Delivery mode ${delivery.mode} is not supported`);
  const url = delivery.url ?? "";
  const secret = delivery.secret ?? "";
  if (!isCallbackUrl(url)) fail(EventErrorCode.InvalidParams, "delivery.url must be a public https URL");
  if (!isWebhookSecret(secret)) {
    fail(EventErrorCode.InvalidParams, "delivery.secret must be whsec_ and base64 of 24 to 64 bytes");
  }
  const agent = await onlineHandle(caller.clientId);
  if (!agent) fail(EventErrorCode.Forbidden, "This connection has no short name to be mentioned by");

  const id = subscriptionId(caller, url, params.name);
  // An expired subscription is gone for good: its row is cleared on the person's next
  // subscribe, so neither its proof nor the row outlives the granted lifetime.
  await getDb()
    .delete(agentEventSubscription)
    .where(and(eq(agentEventSubscription.userId, caller.userId), lte(agentEventSubscription.refreshBefore, new Date())));
  const verifiedAt = (await isVerified(caller.userId, url, secret))
    ? new Date()
    : await verifyEndpoint(caller.userId, id, url, secret);
  const refreshBefore = new Date(Date.now() + grantedTtl(params.ttlMs));
  const stored = { secret: sealText("webhook-cipher", secret), secretFingerprint: fingerprint(secret) };
  await getDb()
    .insert(agentEventSubscription)
    .values({
      id,
      userId: caller.userId,
      clientId: caller.clientId,
      handle: agent.handle,
      name: params.name,
      url,
      ...stored,
      refreshBefore,
      verifiedAt,
    })
    .onConflictDoUpdate({
      target: agentEventSubscription.id,
      set: {
        handle: agent.handle,
        ...stored,
        refreshBefore,
        verifiedAt,
        lastError: null,
      },
    });
  return { id, refreshBefore: refreshBefore.toISOString(), cursor: null, truncated: false };
}

/** Remove the caller's subscription; removing one that is not there is not an error. */
export async function unsubscribe(
  caller: McpCaller,
  params: { name: string; arguments?: Record<string, unknown> | undefined; url: string },
): Promise<Record<string, never>> {
  checkEvent(params.name, params.arguments);
  await getDb()
    .delete(agentEventSubscription)
    .where(
      and(
        eq(agentEventSubscription.id, subscriptionId(caller, params.url, params.name)),
        eq(agentEventSubscription.userId, caller.userId),
      ),
    );
  return {};
}

// A URL this person proved with this very secret, under a subscription still alive, needs
// no new handshake: the endpoint answered for it before. A new secret re-proves, since signatures change.
async function isVerified(userId: string, url: string, secret: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: agentEventSubscription.id })
    .from(agentEventSubscription)
    .where(
      and(
        eq(agentEventSubscription.userId, userId),
        eq(agentEventSubscription.url, url),
        eq(agentEventSubscription.secretFingerprint, fingerprint(secret)),
        isNotNull(agentEventSubscription.verifiedAt),
        gt(agentEventSubscription.refreshBefore, new Date()),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** A stable stand-in for the secret to match on: keyed, so the rows alone cannot test guesses. */
function fingerprint(secret: string): string {
  return createHmac("sha256", keyFor("webhook-fingerprint")).update(secret).digest("base64url");
}

/** POST the verification challenge and require it echoed back; the time it was proven. */
async function verifyEndpoint(userId: string, id: string, url: string, secret: string): Promise<Date> {
  if (!(await HANDSHAKES.allow(userId, HANDSHAKE_WINDOW_SECONDS, HANDSHAKE_MAX))) {
    fail(EventErrorCode.CallbackEndpointError, "Too many endpoint verifications; try again in an hour", {
      reason: "rate_limited",
    });
  }
  const challenge = randomBytes(24).toString("base64url");
  const result = await webhookTransport().send({
    url,
    secret,
    subscriptionId: id,
    webhookId: `msg_verification_${randomBytes(12).toString("hex")}`,
    body: JSON.stringify({ type: "verification", challenge }),
  });
  if (!result.ok) endpointFailed(result.error);
  if (!echoes(result.body, challenge)) endpointFailed("challenge_failed");
  return new Date();
}

/** Whether an answer is a JSON object carrying exactly our challenge. */
function echoes(body: string, challenge: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (_error: unknown) {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null || !("challenge" in parsed)) return false;
  const echoed = parsed.challenge;
  if (typeof echoed !== "string") return false;
  const a = Buffer.from(echoed);
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The extension's callback error, with the reason category and nothing from the endpoint. */
function endpointFailed(reason: WebhookError | "challenge_failed"): never {
  fail(EventErrorCode.CallbackEndpointError, "The webhook endpoint did not pass verification", { reason });
}
