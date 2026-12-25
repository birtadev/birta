// The agent's write into a review thread: reply, close with a report,
// reopen with a reason — on the draft, or on the live version when there is none —
// and every refusal naming its reason first.

import { describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { replyToThreadTool } from "@/lib/mcp/review-tools";
import { createVersionTool } from "@/lib/mcp/version-tools";
import { replyToThread, type AgentReply } from "@/lib/review/agent-write";
import { setThreadResolved } from "@/lib/review/writes";

import { HOME, OWNER, demo, draft, publishPages, remarkOnHeading, threadNo, threadsFixture } from "./helpers/threads-fixture";

threadsFixture();

/** One call as the agent makes it, with the defaults a test does not care about. */
function reply(thread: number, fields: Partial<AgentReply> = {}): AgentReply {
  return { userId: OWNER, agentName: "Claude", thread, message: "Done in v2", state: null, ...fields };
}

describe("on the live version", () => {
  test("a reply lands in the thread, signed as the agent of its person", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);

    const outcome = await replyToThread(await demo(), reply(thread.number));
    expect(outcome).toEqual({ kind: "replied", version: 1, thread: thread.number, state: "open", changed: false });

    const [human, message] = (await threadNo(v1.id, thread.number))?.messages ?? [];
    expect(message).toMatchObject({ kind: "agent", agent: true, agentName: "Claude", authorId: OWNER, version: 1 });
    // Signed with the person it acts for, exactly as that person signs their own.
    expect(message?.author).toBe(human?.author ?? "");
  });

  test("closing needs its message, and both land in one go", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    const outcome = await replyToThread(await demo(), reply(thread.number, { state: "resolved" }));
    expect(outcome).toMatchObject({ kind: "replied", state: "resolved", changed: true });
    const after = await threadNo(v1.id, thread.number);
    expect(after?.resolvedAt).not.toBeNull();
    expect(after?.messages).toHaveLength(2);
  });

  test("the same close twice leaves one report and refuses the second", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await replyToThread(await demo(), reply(thread.number, { state: "resolved" }));
    const again = await replyToThread(await demo(), reply(thread.number, { state: "resolved" }));
    expect(again).toEqual({ kind: "wrong-state", version: 1, thread: thread.number, state: "resolved" });
    expect((await threadNo(v1.id, thread.number))?.messages).toHaveLength(2);
  });

  test("a person who closed first wins, and the agent is told so", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await setThreadResolved((await demo()).id, thread.id, OWNER, true);
    const outcome = await replyToThread(await demo(), reply(thread.number, { state: "resolved" }));
    expect(outcome.kind).toBe("wrong-state");
  });

  test("reopening a resolved thread takes the reason with it", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await setThreadResolved((await demo()).id, thread.id, OWNER, true);
    const outcome = await replyToThread(await demo(), reply(thread.number, { state: "open", message: "Not fixed" }));
    expect(outcome).toMatchObject({ kind: "replied", state: "open", changed: true });
    expect((await threadNo(v1.id, thread.number))?.resolvedAt).toBeNull();
  });
});

describe("with a draft", () => {
  test("writes on the draft, marked with it, and the state reads the same on the live version", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo", v1.version);
    const d = await draft();

    const outcome = await replyToThread(await demo(), reply(thread.number, { state: "resolved" }));
    expect(outcome).toMatchObject({ kind: "replied", version: d.version, state: "resolved" });
    const onDraft = await threadNo(d.id, thread.number);
    expect(onDraft?.resolvedAt).not.toBeNull();
    expect(onDraft?.messages[1]?.version).toBe(d.version);
    // One state for the project.
    expect((await threadNo(v1.id, thread.number))?.resolvedAt).not.toBeNull();
  });
});

describe("refusals", () => {
  test("no such thread on the version the agent works on", async () => {
    await publishPages({ "index.html": HOME });
    expect(await replyToThread(await demo(), reply(42))).toEqual({ kind: "not-found", version: 1, thread: 42 });
  });

  test("a project with no version at all has no threads", async () => {
    expect(await replyToThread(await demo(), reply(1))).toEqual({ kind: "not-found", version: null, thread: 1 });
  });

  test("an empty or oversized message adds nothing", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    expect(await replyToThread(await demo(), reply(thread.number, { message: "  \u0000 " }))).toMatchObject({
      kind: "invalid",
      problem: "empty",
    });
    expect(await replyToThread(await demo(), reply(thread.number, { message: "x".repeat(201) }))).toMatchObject({
      kind: "invalid",
      problem: "too-long",
      maxLength: 200,
    });
    expect((await threadNo(v1.id, thread.number))?.messages).toHaveLength(1);
  });

  test("a full version refuses the reply and the close with it", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    const saved = process.env.REVIEW_MAX_COMMENTS_PER_PROJECT;
    process.env.REVIEW_MAX_COMMENTS_PER_PROJECT = "1";
    try {
      const outcome = await replyToThread(await demo(), reply(thread.number, { state: "resolved" }));
      expect(outcome).toEqual({ kind: "full", version: 1, limit: 1 });
    } finally {
      process.env.REVIEW_MAX_COMMENTS_PER_PROJECT = saved;
    }
    expect((await threadNo(v1.id, thread.number))?.resolvedAt).toBeNull();
  });
});

describe("the online tool", () => {
  test("names the reason first and signs with the registered client", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await getDb().insert(schema.oauthClient).values({
      id: "app-1",
      clientId: "client-1",
      name: "Cursor",
      redirectUris: ["https://example.com/cb"],
      disabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const caller = { userId: OWNER, clientId: "client-1" };

    const done = await replyToThreadTool(caller, "demo", thread.number, "Bigger now", "resolved");
    expect(done).toEqual({ text: `Resolved thread #${thread.number} on version 1; your message is the last one in it.`, isError: false });
    const again = await replyToThreadTool(caller, "demo", thread.number, "Bigger now", "resolved");
    expect(again.isError).toBe(true);
    expect(again.text.startsWith("Wrong state:")).toBe(true);
    expect((await replyToThreadTool(caller, "demo", 99, "x", undefined)).text.startsWith("Not found:")).toBe(true);
    // A project out of reach names its reason first too.
    const away = await replyToThreadTool(caller, "nope", thread.number, "x", undefined);
    expect(away.isError).toBe(true);
    expect(away.text.startsWith("No project: ")).toBe(true);

    const [row] = await getDb()
      .select({ agentName: schema.reviewMessage.agentName })
      .from(schema.reviewMessage)
      .where(eq(schema.reviewMessage.authorKind, "agent"));
    expect(row?.agentName).toBe("Cursor");
  });
});
