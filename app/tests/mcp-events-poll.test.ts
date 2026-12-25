// Poll delivery of the MCP events extension (SEP-3415) on the online connection: an agent
// with no public address asks for its mentions since a cursor, over the real protocol.

import { beforeEach, describe, expect, test } from "bun:test";

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer, ProtocolError } from "@modelcontextprotocol/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { reviewThread } from "@/lib/db/schema";
import { NEXT_POLL_MS } from "@/lib/mcp/events/poll";
import { registerEvents } from "@/lib/mcp/events/register";
import type { McpCaller } from "@/lib/mcp/session";
import { listAgentMentions } from "@/lib/review/agent-mentions";
import { noteMention } from "@/lib/review/mentions";

import { seedGrant } from "./helpers/oauth-grant";
import { HOME, OWNER, publishPages, remarkOnHeading, threadsFixture } from "./helpers/threads-fixture";

const fixture = threadsFixture();

const CLAUDE: McpCaller = { userId: OWNER, clientId: "claude-code-client" };
const NAMELESS: McpCaller = { userId: OWNER, clientId: "unknown-client" };
const Anything = z.record(z.string(), z.unknown());

const PolledSchema = z.object({
  events: z.array(
    z.object({ eventId: z.string(), name: z.string(), timestamp: z.string(), data: Anything }),
  ),
  cursor: z.string(),
  truncated: z.boolean(),
  hasMore: z.boolean(),
  nextPollMs: z.number(),
});

/** A real client talking to a server with the events registered for one caller. */
async function connect(caller: McpCaller = CLAUDE): Promise<Client> {
  const server = new McpServer({ name: "birta", version: "0.0.0" });
  registerEvents(server, caller);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "probe", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}

/** One events/poll call for thread.mention. */
async function poll(client: Client, cursor: string | null, extra: Record<string, unknown> = {}): Promise<z.infer<typeof PolledSchema>> {
  return await client.request(
    { method: "events/poll", params: { name: "thread.mention", cursor, ...extra } },
    PolledSchema,
  );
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

/** Mention Claude in a new remark thread, as the owner does on the page. */
async function mentionClaude(text: string, versionId: string): Promise<void> {
  const thread = await remarkOnHeading(versionId, text);
  await noteMention({ kind: "member", userId: OWNER, role: "owner" }, thread.id, thread.messages[0]?.id ?? "", text);
}

beforeEach(async () => {
  // Claude's loopback redirect gives the connection the short name "claude".
  await seedGrant(fixture.db(), {
    userId: OWNER,
    clientId: CLAUDE.clientId,
    name: "Claude Code",
    redirectUris: ["http://localhost/callback"],
  });
});

describe("polling for mentions", () => {
  test("a null cursor starts from now: older mentions are not replayed", async () => {
    const live = await publishPages({ "index.html": HOME });
    await mentionClaude("@claude earlier", live.id);
    expect(await listAgentMentions(OWNER, "claude")).toHaveLength(1);
    const client = await connect();
    // maxAgeMs is taken whatever it is: there is no retention floor to apply it to.
    const first = await poll(client, null, { maxAgeMs: 0 });
    expect(first).toMatchObject({ events: [], truncated: false, hasMore: false, nextPollMs: NEXT_POLL_MS });
    expect(first.cursor).not.toBe("");
    expect((await poll(client, first.cursor)).events).toHaveLength(0);
  });

  test("a mention after the cursor arrives once as a thread.mention event", async () => {
    const live = await publishPages({ "index.html": HOME });
    const client = await connect();
    const start = await poll(client, null);
    await mentionClaude("@claude make it blue", live.id);
    const next = await poll(client, start.cursor);
    const [stored] = await listAgentMentions(OWNER, "claude");
    expect(next.events).toHaveLength(1);
    expect(next.events[0]).toMatchObject({
      eventId: stored?.id,
      name: "thread.mention",
      data: { project: "demo", thread: 1, message: "@claude make it blue" },
    });
    expect(next.events[0]?.timestamp).toBe(stored?.mentionedAt.toISOString() ?? "");
    expect(next).toMatchObject({ truncated: false, hasMore: false });
    expect((await poll(client, next.cursor)).events).toHaveLength(0);
  });

  test("maxEvents pages oldest first with hasMore, without repeats", async () => {
    const live = await publishPages({ "index.html": HOME });
    const client = await connect();
    const start = await poll(client, null);
    for (const word of ["one", "two", "three"]) await mentionClaude(`@claude ${word}`, live.id);
    const first = await poll(client, start.cursor, { maxEvents: 2 });
    expect(first.events.map((event) => event.data.message)).toEqual(["@claude one", "@claude two"]);
    expect(first.hasMore).toBe(true);
    const second = await poll(client, first.cursor, { maxEvents: 2 });
    expect(second.events.map((event) => event.data.message)).toEqual(["@claude three"]);
    expect(second.hasMore).toBe(false);
  });

  test("an unknown cursor is a fresh place with truncated, not an error", async () => {
    const live = await publishPages({ "index.html": HOME });
    await mentionClaude("@claude earlier", live.id);
    const client = await connect();
    for (const cursor of [
      "garbage",
      "m_00000000-0000-0000-0000-000000000000",
      "m_2026-02-31T10:00:00.000000Z_00000000-0000-0000-0000-000000000000",
      "m_0000-01-01T00:00:00.000000Z_00000000-0000-0000-0000-000000000000",
    ]) {
      const lost = await poll(client, cursor);
      expect(lost).toMatchObject({ events: [], truncated: true, hasMore: false });
      expect((await poll(client, lost.cursor)).events).toHaveLength(0);
    }
  });

  test("deleting the thread behind the cursor loses no later mention", async () => {
    const live = await publishPages({ "index.html": HOME });
    const client = await connect();
    const start = await poll(client, null);
    await mentionClaude("@claude first", live.id);
    const first = await poll(client, start.cursor);
    expect(first.events).toHaveLength(1);
    // The person deletes the finished thread, then calls the agent elsewhere before its next poll.
    const [done] = await getDb().select({ id: reviewThread.id }).from(reviewThread);
    if (!done) throw new Error("no thread");
    await getDb().delete(reviewThread).where(eq(reviewThread.id, done.id));
    await mentionClaude("@claude second", live.id);
    const next = await poll(client, first.cursor);
    expect(next.truncated).toBe(false);
    expect(next.events.map((event) => event.data.message)).toEqual(["@claude second"]);
  });

  test("a mention in a resolved thread is passed over, the cursor still moves", async () => {
    const live = await publishPages({ "index.html": HOME });
    const client = await connect();
    const start = await poll(client, null);
    await mentionClaude("@claude first", live.id);
    // Resolving every thread hides the first mention from the log, as list_mentions does.
    await getDb().update(reviewThread).set({ resolvedAt: new Date() });
    await mentionClaude("@claude second", live.id);
    const next = await poll(client, start.cursor);
    expect(next.events.map((event) => event.data.message)).toEqual(["@claude second"]);
  });

  test("bad calls are refused with the extension's codes", async () => {
    const client = await connect();
    expect(await codeOf(client.request({ method: "events/poll", params: { name: "nope", cursor: null } }, Anything))).toBe(-32023);
    expect(
      await codeOf(
        client.request({ method: "events/poll", params: { name: "thread.mention", arguments: { a: 1 }, cursor: null } }, Anything),
      ),
    ).toBe(-32602);
    expect(await codeOf(client.request({ method: "events/poll", params: { name: "thread.mention", cursor: 5 } }, Anything))).toBe(-32602);
    const nameless = await connect(NAMELESS);
    expect(await codeOf(poll(nameless, null))).toBe(-32024);
  });
});

describe("advertising poll", () => {
  test("the event lists poll beside webhook", async () => {
    const client = await connect();
    const listed = await client.request({ method: "events/list" }, Anything);
    expect(listed).toMatchObject({ events: [{ name: "thread.mention", delivery: ["webhook", "poll"] }] });
  });

  test("the capability is declared under extensions as SEP-3415 says, and at the top level for ChatGPT", async () => {
    // The SDK's own client drops capability keys it does not know, so read the wire.
    const server = new McpServer({ name: "birta", version: "0.0.0" });
    registerEvents(server, CLAUDE);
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
    expect(answers[0]).toMatchObject({
      id: 1,
      result: {
        capabilities: { extensions: { "io.modelcontextprotocol/events": {} }, events: { listChanged: false } },
      },
    });
  });
});
