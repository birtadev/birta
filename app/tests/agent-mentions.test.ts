// Mentioning one's own connected agent in a thread: the short name each tool
// answers to, which "@name" counts as a mention, and what the agent reads back with
// list_mentions.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { projectAccess, reviewAgentMention, reviewThread } from "@/lib/db/schema";
import { listMentionsTool } from "@/lib/mcp/review-tools";
import { connectedAgents, handleFor } from "@/lib/review/agent-handles";
import { listAgentMentions, mentionedHandles } from "@/lib/review/agent-mentions";
import { noteMention } from "@/lib/review/mentions";
import type { ReviewThread } from "@/lib/review/repo";
import type { ReviewViewer } from "@/lib/review/viewer";

import { seedGrant } from "./helpers/oauth-grant";
import { makeEnvHelpers } from "./helpers/env";
import { seedUser } from "./helpers/test-db";
import { HOME, OWNER, demo, publishPages, remarkOnHeading, threadsFixture } from "./helpers/threads-fixture";

const fixture = threadsFixture();
// "@birta" queues the built-in agent, whose queue reads the notification cycle's settings.
const ENV: Record<string, string> = {
  NOTIFICATION_WINDOW_SECONDS: "900",
  NOTIFICATION_SWEEP_SECONDS: "0",
};
const env = makeEnvHelpers(Object.keys(ENV));
let saved: Map<string, string | undefined>;
beforeEach(() => {
  saved = env.applyEnv(ENV);
});
afterEach(() => env.restoreEnv(saved));
const OWNER_VIEWER: ReviewViewer = { kind: "member", userId: OWNER, role: "owner" };
beforeEach(async () => {
  await seedGrant(fixture.db(), { userId: OWNER, clientId: "claude-code-client", name: "Claude Code (plugin:birta:birta)" });
  await seedGrant(fixture.db(), {
    userId: OWNER,
    clientId: "chatgpt-client",
    name: "ChatGPT",
    redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
  });
});

/** A new thread with this text as its first message, noted as the API notes it. */
async function said(body: string, viewer: ReviewViewer = OWNER_VIEWER): Promise<ReviewThread> {
  // The body rides in a second page: a draft equal to the live version is not published.
  const live = await publishPages({ "index.html": HOME, "about.html": `<p>${body}</p>` });
  const thread = await remarkOnHeading(live.id, body);
  await noteMention(viewer, thread.id, thread.messages[0]?.id ?? "", body);
  return thread;
}

describe("short names", () => {
  test.each([
    ["Claude Code (plugin:birta:birta)", "", "claude"],
    ["claude-code", "", "claude"],
    ["Claude", "https://claude.ai/api/mcp/auth_callback", "claude-ai"],
    ["Claude", "", "claude-ai"],
    ["My chat", "https://chatgpt.com/connector_platform_oauth_redirect", "chatgpt"],
    ["codex-publication", "", "codex"],
    ["cursor-vscode", "", "cursor"],
    ["Hermes Agent", "", "hermes"],
    ["opencode", "", "opencode"],
    ["Zed Agent", "", "zed"],
    ["Ñandú tool", "", "nandu"],
  ])("%p (%p) → %p", (name, callbacks, handle) => {
    expect(handleFor(name, callbacks === "" ? [] : [callbacks])?.handle).toBe(handle);
  });

  test("the built-in agent's name, an empty name and a non-Latin one have none", () => {
    expect(handleFor("Birta")).toBeNull();
    expect(handleFor("")).toBeNull();
    expect(handleFor(null)).toBeNull();
    expect(handleFor("代理")).toBeNull();
  });

  test("every connection of one tool answers to one short name", async () => {
    await seedGrant(fixture.db(), { userId: OWNER, clientId: "claude-code-cli", name: "claude-code" });
    await seedGrant(fixture.db(), { userId: OWNER, clientId: "stale", name: "Cursor", live: false });
    const agents = await connectedAgents(OWNER);
    expect(agents.map((agent) => [agent.handle, agent.label])).toEqual([
      ["chatgpt", "ChatGPT"],
      ["claude", "Claude Code"],
    ]);
    expect(agents[1]?.clientIds).toHaveLength(2);
  });
});

describe("what counts as a mention", () => {
  test.each([
    ["@claude fix it", ["claude"]],
    ["Ask @ChatGPT, then @claude.", ["chatgpt", "claude"]],
    ["mail claude@example.com", []],
    ["see @claude.ai", []],
    ["@claude-ai and @codex", ["claude-ai", "codex"]],
  ])("%p → %p", (text, handles) => {
    expect([...mentionedHandles(text)].sort()).toEqual(handles);
  });
});

describe("recording a mention", () => {
  test("the person's own agent is recorded once per message, another name stays text", async () => {
    await said("@claude make it blue, @claude please; @cursor too");
    const rows = await getDb().select().from(reviewAgentMention);
    expect(rows.map((row) => row.handle)).toEqual(["claude"]);
  });

  test("the comment role and a guest record nothing", async () => {
    await said("@claude hi", { kind: "member", userId: OWNER, role: "comment" });
    await said("@claude hi", { kind: "guest", guestId: "g1", role: "comment" });
    expect(await getDb().select().from(reviewAgentMention)).toHaveLength(0);
  });

  test("on an instance no built-in agent is there to call", async () => {
    await said("@birta and @claude, look");
    const rows = await getDb().select().from(reviewAgentMention);
    expect(rows.map((row) => row.handle)).toEqual(["claude"]);
  });
});

describe("list_mentions", () => {
  test("lists the agent's mentions in open threads only, newest first", async () => {
    const first = await said("@claude first");
    await said("@claude second");
    await said("@chatgpt not for claude");
    await getDb().update(reviewThread).set({ resolvedAt: new Date() }).where(eq(reviewThread.id, first.id));
    const mentions = await listAgentMentions(OWNER, "claude");
    expect(mentions.map((mention) => mention.message)).toEqual(["@claude second"]);
    expect(mentions[0]).toMatchObject({ project: "demo", projectName: "demo", thread: 2 });
  });

  test("another person's mention of their own agent is not listed", async () => {
    await seedUser(fixture.db(), "u2", "u2@example.com");
    await seedGrant(fixture.db(), { userId: "u2", clientId: "claude-code-u2", name: "Claude Code" });
    const project = await demo();
    await getDb().insert(projectAccess).values({ id: "a2", projectId: project.id, userId: "u2", role: "edit" });
    await said("@claude from u2", { kind: "member", userId: "u2", role: "edit" });
    expect(await listAgentMentions(OWNER, "claude")).toEqual([]);
    expect(await listAgentMentions("u2", "claude")).toHaveLength(1);
    // Losing the right to mention hides what was asked before.
    await getDb().update(projectAccess).set({ role: "comment" }).where(eq(projectAccess.id, "a2"));
    expect(await listAgentMentions("u2", "claude")).toEqual([]);
  });

  test("the online tool lists by the chat's short name", async () => {
    await said("@chatgpt make it blue");
    const answer = await listMentionsTool({ userId: OWNER, clientId: "chatgpt-client" });
    expect(answer.isError).toBe(false);
    expect(answer.text).toContain("@chatgpt is mentioned");
    expect(answer.text).toContain("  > @chatgpt make it blue");
  });

  test("a chat without a short name is told nobody can mention it", async () => {
    await seedGrant(fixture.db(), { userId: OWNER, clientId: "nameless", name: null });
    const answer = await listMentionsTool({ userId: OWNER, clientId: "nameless" });
    expect(answer.text).toStartWith("Nobody can mention you");
  });
});
