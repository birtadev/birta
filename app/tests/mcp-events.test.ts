// The MCP events extension on the online connection: subscribing an agent to
// its mentions over a webhook, proving the endpoint, and delivering a mention signed —
// only while the subscription is fresh and the person's grant to that agent is alive.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { McpServer } from "@modelcontextprotocol/server";
import { ProtocolError } from "@modelcontextprotocol/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { agentEventSubscription, oauthRefreshToken } from "@/lib/db/schema";
import { deliverMention, setTestWebhooks } from "@/lib/mcp/events/deliver";
import { registerEvents } from "@/lib/mcp/events/register";
import { grantedTtl, isWebhookSecret, subscribe, unsubscribe } from "@/lib/mcp/events/subscriptions";
import { isCallbackUrl, isPublicAddress, publicLookup, signWebhook, type WebhookPost, type WebhookResult } from "@/lib/mcp/events/webhook";
import type { McpCaller } from "@/lib/mcp/session";
import { listAgentMentions } from "@/lib/review/agent-mentions";
import { openText } from "@/lib/sealed";
import { noteMention } from "@/lib/review/mentions";

import { seedGrant } from "./helpers/oauth-grant";
import { HOME, OWNER, publishPages, remarkOnHeading, threadsFixture } from "./helpers/threads-fixture";

const fixture = threadsFixture();

const CHATGPT: McpCaller = { userId: OWNER, clientId: "chatgpt-client" };
const URL_A = "https://hooks.example.com/birta";
const SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;

/** A webhook endpoint that answers the challenge and records every POST. */
function endpoint(answer: (post: WebhookPost) => WebhookResult = echo): WebhookPost[] {
  const posts: WebhookPost[] = [];
  setTestWebhooks({
    send: async (post) => {
      posts.push(post);
      return answer(post);
    },
    wait: async () => {},
  });
  return posts;
}

/** The answer of a well-behaved endpoint: the challenge back, else plain 200. */
function echo(post: WebhookPost): WebhookResult {
  const body: unknown = JSON.parse(post.body);
  const challenge = typeof body === "object" && body !== null && "challenge" in body ? body.challenge : null;
  return { ok: true, status: 200, body: challenge === null ? "" : JSON.stringify({ challenge }) };
}

/** The extension's error code a call fails with. */
async function codeOf(call: Promise<unknown>): Promise<number | null> {
  try {
    await call;
    return null;
  } catch (error: unknown) {
    return error instanceof ProtocolError ? error.code : null;
  }
}

beforeEach(async () => {
  await seedGrant(fixture.db(), {
    userId: OWNER,
    clientId: CHATGPT.clientId,
    name: "ChatGPT",
    redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
  });
});
afterEach(() => setTestWebhooks(undefined));

describe("callback addresses", () => {
  test.each([
    ["https://hooks.example.com/x", true],
    ["http://hooks.example.com/x", false],
    ["https://user:pw@hooks.example.com/x", false],
    ["https://127.0.0.1/x", false],
    ["https://10.1.2.3/x", false],
    ["https://[::1]/x", false],
    ["https://169.254.169.254/latest", false],
    ["https://8.8.8.8/x", true],
    ["https://[::ffff:127.0.0.1]/x", false],
    ["not a url", false],
  ])("%p → %p", (url, expected) => {
    expect(isCallbackUrl(url)).toBe(expected);
  });

  test("private ranges are not public, a global one is", () => {
    expect(isPublicAddress("192.168.1.1")).toBe(false);
    expect(isPublicAddress("fd00::1")).toBe(false);
    expect(isPublicAddress("1.1.1.1")).toBe(true);
    expect(isPublicAddress("2606:4700::1111")).toBe(true);
    expect(isPublicAddress("::ffff:8.8.8.8")).toBe(false);
    // 6to4 embeds an IPv4 address, private or not, and its relay range is anycast.
    expect(isPublicAddress("2002:c0a8:101::1")).toBe(false);
    expect(isPublicAddress("192.88.99.1")).toBe(false);
  });

  test.each([true, false])("the connect-time lookup refuses a private name (all: %p)", async (all) => {
    const answer = await new Promise<{ error: NodeJS.ErrnoException | null; address: unknown }>((resolve) => {
      publicLookup("localhost", { all }, (error, address) => resolve({ error, address }));
    });
    expect(answer.error?.code).toBe("ECONNREFUSED");
    expect(answer.address).toEqual(all ? [] : "");
  });

  test("the signature is Standard Webhooks' HMAC over id.timestamp.body", () => {
    const key = Buffer.alloc(32, 7);
    const mac = createHmac("sha256", key).update("msg_1.1700000000.{}").digest("base64");
    expect(signWebhook(SECRET, "msg_1", 1_700_000_000, "{}")).toBe(`v1,${mac}`);
  });
});

describe("subscribing", () => {
  test("proves a new endpoint with a signed challenge and stores a verified subscription", async () => {
    const posts = endpoint();
    const result = await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    expect(posts).toHaveLength(1);
    expect(posts[0]?.webhookId).toStartWith("msg_verification_");
    expect(JSON.parse(posts[0]?.body ?? "{}")).toMatchObject({ type: "verification" });
    const [row] = await getDb().select().from(agentEventSubscription);
    expect(row).toMatchObject({ id: result.id, handle: "chatgpt", url: URL_A, clientId: CHATGPT.clientId });
    expect(row?.verifiedAt).not.toBeNull();
    // The secret is kept encrypted and matched by a keyed fingerprint, never in the clear.
    expect(row?.secret).not.toContain(SECRET.slice(6));
    expect(openText("webhook-cipher", row?.secret ?? null)).toBe(SECRET);
    expect(row?.secretFingerprint).not.toContain(SECRET.slice(6));
  });

  test("subscribing again refreshes the same row without a second handshake", async () => {
    const posts = endpoint();
    const first = await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    const again = await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    expect(again.id).toBe(first.id);
    expect(posts).toHaveLength(1);
    expect(await getDb().select().from(agentEventSubscription)).toHaveLength(1);
  });

  test("an expired subscription is cleared and its URL proved again", async () => {
    const posts = endpoint();
    await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    await getDb().update(agentEventSubscription).set({ refreshBefore: new Date(Date.now() - 1000) });
    await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    expect(posts).toHaveLength(2);
    const rows = await getDb().select().from(agentEventSubscription);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.refreshBefore.getTime()).toBeGreaterThan(Date.now());
  });

  test("an endpoint that does not echo the challenge is refused with the reason", async () => {
    endpoint(() => ({ ok: true, status: 200, body: "{\"challenge\":\"wrong\"}" }));
    let caught: unknown;
    try {
      await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    } catch (error: unknown) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ProtocolError);
    if (caught instanceof ProtocolError) {
      expect(caught.code).toBe(-32027);
      expect(caught.data).toEqual({ reason: "challenge_failed" });
    }
    expect(await getDb().select().from(agentEventSubscription)).toHaveLength(0);
  });

  test("a failing endpoint reports its category", async () => {
    endpoint(() => ({ ok: false, status: 503, error: "http_5xx" }));
    expect(
      await codeOf(subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } })),
    ).toBe(-32027);
  });

  test("one person's endpoint handshakes are capped per hour", async () => {
    const posts = endpoint(() => ({ ok: false, status: 503, error: "http_5xx" }));
    // A caller of its own, so the hourly budget of the other tests stays whole.
    const caller: McpCaller = { userId: "handshake-budget", clientId: CHATGPT.clientId };
    const attempt = async (n: number): Promise<unknown> => {
      try {
        await subscribe(caller, { name: "thread.mention", delivery: { mode: "webhook", url: `${URL_A}/${n}`, secret: SECRET } });
        return null;
      } catch (error: unknown) {
        return error instanceof ProtocolError ? error.data : null;
      }
    };
    for (let n = 0; n < 20; n += 1) expect(await attempt(n)).toEqual({ reason: "http_5xx" });
    expect(await attempt(20)).toEqual({ reason: "rate_limited" });
    expect(posts).toHaveLength(20);
  });

  test("bad parameters are refused before any request leaves", async () => {
    const posts = endpoint();
    const webhook = { mode: "webhook", url: URL_A, secret: SECRET };
    expect(await codeOf(subscribe(CHATGPT, { name: "site.published", delivery: webhook }))).toBe(-32023);
    expect(await codeOf(subscribe(CHATGPT, { name: "thread.mention", arguments: { project: "demo" }, delivery: webhook }))).toBe(-32602);
    expect(await codeOf(subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "poll" } }))).toBe(-32026);
    expect(await codeOf(subscribe(CHATGPT, { name: "thread.mention", delivery: { ...webhook, url: "https://10.0.0.1/x" } }))).toBe(-32602);
    expect(await codeOf(subscribe(CHATGPT, { name: "thread.mention", delivery: { ...webhook, secret: "whsec_c2hvcnQ=" } }))).toBe(-32602);
    expect(posts).toHaveLength(0);
  });

  test("a connection without a short name may not subscribe", async () => {
    endpoint();
    await seedGrant(fixture.db(), { userId: OWNER, clientId: "nameless", name: null });
    const nameless: McpCaller = { userId: OWNER, clientId: "nameless" };
    expect(
      await codeOf(subscribe(nameless, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } })),
    ).toBe(-32024);
  });

  test("the granted lifetime is between an hour and a day, never unbounded", () => {
    expect(grantedTtl(undefined)).toBe(86_400_000);
    expect(grantedTtl(null)).toBe(86_400_000);
    expect(grantedTtl(1000)).toBe(3_600_000);
    expect(grantedTtl(7 * 86_400_000)).toBe(86_400_000);
    expect(grantedTtl(2 * 3_600_000)).toBe(7_200_000);
  });

  test("secrets must be whsec_ and 24 to 64 bytes", () => {
    expect(isWebhookSecret(SECRET)).toBe(true);
    expect(isWebhookSecret(`whsec_${Buffer.alloc(16).toString("base64")}`)).toBe(false);
    expect(isWebhookSecret(`whsec_${Buffer.alloc(65).toString("base64")}`)).toBe(false);
    expect(isWebhookSecret(Buffer.alloc(32).toString("base64"))).toBe(false);
  });

  test("unsubscribing removes the row and is quiet when there is none", async () => {
    endpoint();
    await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    await unsubscribe(CHATGPT, { name: "thread.mention", url: URL_A });
    await unsubscribe(CHATGPT, { name: "thread.mention", url: URL_A });
    expect(await getDb().select().from(agentEventSubscription)).toHaveLength(0);
  });
});

describe("delivering a mention", () => {
  /** Subscribe ChatGPT, then mention it in a new thread; the mention as it was stored. */
  async function mentionChatgpt(posts: WebhookPost[]): Promise<void> {
    await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    posts.length = 0;
    const live = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(live.id, "@chatgpt make it blue");
    await noteMention({ kind: "member", userId: OWNER, role: "owner" }, thread.id, thread.messages[0]?.id ?? "", "@chatgpt make it blue");
  }

  /** Wait for the fire-and-forget delivery to land. */
  async function settle(posts: WebhookPost[], count: number): Promise<void> {
    for (let i = 0; i < 50 && posts.length < count; i += 1) await Bun.sleep(10);
  }

  test("a mention reaches the subscribed agent as a thread.mention event", async () => {
    const posts = endpoint();
    await mentionChatgpt(posts);
    await settle(posts, 1);
    expect(posts).toHaveLength(1);
    // Signed with the secret the agent gave, read back from its encrypted store.
    expect(posts[0]?.secret).toBe(SECRET);
    const event: unknown = JSON.parse(posts[0]?.body ?? "{}");
    const [stored] = await listAgentMentions(OWNER, "chatgpt");
    expect(event).toMatchObject({
      eventId: stored?.id,
      name: "thread.mention",
      data: { project: "demo", thread: 1, message: "@chatgpt make it blue" },
    });
    const [row] = await getDb().select().from(agentEventSubscription);
    expect(row?.lastDeliveryAt).not.toBeNull();
  });

  test("a secret that cannot be read sends nothing, and the mention stays listed", async () => {
    const posts = endpoint();
    const { id } = await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    await getDb().update(agentEventSubscription).set({ secret: "not.a.cipher" }).where(eq(agentEventSubscription.id, id));
    posts.length = 0;
    const live = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(live.id, "@chatgpt make it blue");
    await noteMention({ kind: "member", userId: OWNER, role: "owner" }, thread.id, thread.messages[0]?.id ?? "", "@chatgpt make it blue");
    const listed = await listAgentMentions(OWNER, "chatgpt");
    expect(listed).toHaveLength(1);
    // Delivered again and awaited: "nothing sent" is then a fact, not a race with the
    // fire-and-forget announcement, which meets the same unreadable row.
    const [mention] = listed;
    if (mention) expect(await deliverMention(OWNER, "chatgpt", mention)).toBe(0);
    expect(posts).toHaveLength(0);
  });

  test("a failing endpoint is retried with the same id, a gone one is not", async () => {
    let calls = 0;
    const posts = endpoint((post) => {
      if (post.webhookId.startsWith("msg_verification_")) return echo(post);
      calls += 1;
      return calls < 3 ? { ok: false, status: 502, error: "http_5xx" } : { ok: true, status: 200, body: "" };
    });
    const [mention] = await seedMention();
    if (!mention) throw new Error("no mention");
    await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    posts.length = 0;
    expect(await deliverMention(OWNER, "chatgpt", mention)).toBe(1);
    expect(posts).toHaveLength(3);
    expect(new Set(posts.map((post) => post.webhookId)).size).toBe(1);

    const gone = endpoint(() => ({ ok: false, status: 410, error: "http_4xx" }));
    expect(await deliverMention(OWNER, "chatgpt", mention)).toBe(0);
    expect(gone).toHaveLength(1);
    const [row] = await getDb().select().from(agentEventSubscription);
    expect(row?.lastError).toBe("http_4xx");
  });

  test("a revoked grant or an expired subscription receives nothing", async () => {
    const posts = endpoint();
    const [mention] = await seedMention();
    if (!mention) throw new Error("no mention");
    await subscribe(CHATGPT, { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET } });
    posts.length = 0;

    await getDb().update(agentEventSubscription).set({ refreshBefore: new Date(Date.now() - 1000) });
    expect(await deliverMention(OWNER, "chatgpt", mention)).toBe(0);

    await getDb().update(agentEventSubscription).set({ refreshBefore: new Date(Date.now() + 3_600_000) });
    await getDb()
      .update(oauthRefreshToken)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(oauthRefreshToken.clientId, CHATGPT.clientId));
    expect(await deliverMention(OWNER, "chatgpt", mention)).toBe(0);
    expect(posts).toHaveLength(0);
  });

  /** One stored mention of ChatGPT, made before any subscription so nothing is delivered. */
  async function seedMention(): Promise<Awaited<ReturnType<typeof listAgentMentions>>> {
    const live = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(live.id, "@chatgpt hi");
    await noteMention({ kind: "member", userId: OWNER, role: "owner" }, thread.id, thread.messages[0]?.id ?? "", "@chatgpt hi");
    return await listAgentMentions(OWNER, "chatgpt");
  }
});

describe("the protocol", () => {
  /** A real client talking to a server with the events registered for ChatGPT. */
  async function connect(): Promise<Client> {
    const server = new McpServer({ name: "birta", version: "0.0.0" });
    registerEvents(server, CHATGPT);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "probe", version: "0.0.0" });
    await client.connect(clientSide);
    return client;
  }

  const Anything = z.record(z.string(), z.unknown());

  test("the capability is declared at the top level of what initialize answers", async () => {
    // The SDK's own client drops capability keys it does not know, so read the wire.
    const server = new McpServer({ name: "birta", version: "0.0.0" });
    registerEvents(server, CHATGPT);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const answers: unknown[] = [];
    clientSide.onmessage = (message) => {
      answers.push(message);
    };
    await clientSide.start();
    await clientSide.send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "0" } },
    });
    for (let i = 0; i < 50 && answers.length === 0; i += 1) await Bun.sleep(5);
    expect(answers[0]).toMatchObject({ id: 1, result: { capabilities: { events: { listChanged: false } } } });
  });

  test("the event is listed", async () => {
    const client = await connect();
    const listed = await client.request({ method: "events/list" }, Anything);
    expect(listed).toMatchObject({ events: [{ name: "thread.mention", delivery: ["webhook", "poll"] }] });
  });

  test("subscribe answers the id and the grant; malformed params are -32602", async () => {
    endpoint();
    const client = await connect();
    const result = await client.request(
      {
        method: "events/subscribe",
        params: { name: "thread.mention", delivery: { mode: "webhook", url: URL_A, secret: SECRET }, ttlMs: 7_200_000 },
      },
      Anything,
    );
    expect(result).toMatchObject({ id: expect.stringMatching(/^sub_/), cursor: null, truncated: false });
    expect(Date.parse(String(result.refreshBefore)) - Date.now()).toBeGreaterThan(7_000_000);
    expect(await codeOf(client.request({ method: "events/subscribe", params: { name: 5 } }, Anything))).toBe(-32602);
    await client.request(
      { method: "events/unsubscribe", params: { name: "thread.mention", delivery: { url: URL_A } } },
      Anything,
    );
    expect(await getDb().select().from(agentEventSubscription)).toHaveLength(0);
  });
});
