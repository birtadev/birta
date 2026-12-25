// Which of a person's webhooks a message or a lead calls, what
// the call carries, and what stays on the row afterwards. The sender is swapped for
// one that records calls; everything before it — who may read, which agent was named,
// the lead's own fields — is the real code on a real database.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import * as schema from "@/lib/db/schema";
import { insertLead } from "@/lib/leads/lead-repo";
import type { WebhookResult } from "@/lib/mcp/events/webhook";
import type { ReviewViewer } from "@/lib/review/viewer";
import { deliverLead, deliverOwnMessage, noteOwnMessage, sendTest, settleWebhooks } from "@/lib/webhooks/deliver";
import { setTestWebhookSender, type WebhookCall } from "@/lib/webhooks/send";
import { createWebhook, listWebhooks, updateWebhook, type WebhookInput } from "@/lib/webhooks/store";

import { seedGrant } from "./helpers/oauth-grant";
import { seedUser } from "./helpers/test-db";
import { demo, HOME, OWNER, publishPages, remarkOnHeading, threadsFixture } from "./helpers/threads-fixture";

const fixture = threadsFixture();
const OWNER_VIEW: ReviewViewer = { kind: "member", userId: OWNER, role: "owner" };

let calls: WebhookCall[];
let answer: WebhookResult;

beforeEach(() => {
  calls = [];
  answer = { ok: true, status: 200, body: '{"success":true}' };
  setTestWebhookSender(async (call) => {
    calls.push(call);
    return answer;
  });
});

afterEach(async () => {
  await settleWebhooks();
  setTestWebhookSender(undefined);
});

function input(over: Partial<WebhookInput> = {}): WebhookInput {
  return {
    name: "Bot",
    url: "https://hooks.example.com/routine/1",
    key: "secret-key",
    enabled: true,
    onMessage: true,
    messageMode: "mention",
    agentScope: "any",
    handles: [],
    onLead: false,
    ...over,
  };
}

/** A thread on the published home page, opened by the owner. */
async function thread(): Promise<{ id: string; messageId: string }> {
  const version = await publishPages({ "index.html": HOME });
  const made = await remarkOnHeading(version.id);
  return { id: made.id, messageId: made.messages[0]?.id ?? "" };
}

async function connect(userId: string, name: string): Promise<void> {
  await seedGrant(fixture.db(), { userId, clientId: `client-${name}`, name });
}

async function member(userId: string, role: string): Promise<void> {
  await seedUser(fixture.db(), userId, `${userId}@example.com`);
  await fixture.db().insert(schema.projectAccess).values({ id: `a-${userId}`, projectId: (await demo()).id, userId, role });
}

function bodyOf(call: WebhookCall | undefined): Record<string, unknown> {
  return JSON.parse(call?.body ?? "{}") as Record<string, unknown>;
}

test("mentioning my own agent calls the webhook with the key and the whole message", async () => {
  await connect(OWNER, "ChatGPT");
  await createWebhook(OWNER, input());
  const t = await thread();
  const sent = await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "@chatgpt make the title blue" });
  expect(sent).toBe(1);
  expect(calls[0]?.url).toBe("https://hooks.example.com/routine/1");
  expect(calls[0]?.key).toBe("secret-key");
  const body = bodyOf(calls[0]);
  expect(body.event).toBe("thread.message");
  expect(body.mentions).toEqual(["chatgpt"]);
  expect(body.message).toEqual({ id: t.messageId, text: "@chatgpt make the title blue", author: "u1" });
  expect(body.project).toMatchObject({ slug: "demo", name: "demo" });
  const where = body.thread as { number: number; url: string };
  expect(where.number).toBe(1);
  expect(where.url).toContain("#_rt=1");
  expect(body.version).toBe(1);
});

test("a message without a mention, or naming nobody of mine, calls nothing in the mention variant", async () => {
  await connect(OWNER, "ChatGPT");
  await createWebhook(OWNER, input());
  const t = await thread();
  expect(await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "just a note" })).toBe(0);
  expect(await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "@claude please" })).toBe(0);
  // The built-in agent is not one of the person's own.
  expect(await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "@birta please" })).toBe(0);
  expect(calls).toHaveLength(0);
});

test("selected agents: only a mention of a ticked one calls the webhook", async () => {
  await connect(OWNER, "ChatGPT");
  await connect(OWNER, "Claude Code");
  await createWebhook(OWNER, input({ agentScope: "selected", handles: ["claude"] }));
  const t = await thread();
  expect(await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "@chatgpt hi" })).toBe(0);
  expect(await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "@claude hi" })).toBe(1);
});

test("a ticked agent that is no longer connected calls nothing", async () => {
  await createWebhook(OWNER, input({ agentScope: "selected", handles: ["claude"] }));
  const t = await thread();
  expect(await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "@claude hi" })).toBe(0);
});

test("every message I write: called with or without a mention, and without a key when none is set", async () => {
  await createWebhook(OWNER, input({ messageMode: "all", key: undefined }));
  const t = await thread();
  expect(await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "plain" })).toBe(1);
  expect(calls[0]?.key).toBeNull();
  expect(bodyOf(calls[0]).mentions).toEqual([]);
});

test("other people's messages, guests and visitors by link never call my webhook", async () => {
  await createWebhook(OWNER, input({ messageMode: "all" }));
  await member("m1", "comment");
  const t = await thread();
  const message = { id: t.messageId, body: "@chatgpt hi" };
  expect(await deliverOwnMessage({ kind: "member", userId: "m1", role: "comment" }, t.id, message)).toBe(0);
  expect(await deliverOwnMessage({ kind: "guest", guestId: "g1", role: "comment" }, t.id, message)).toBe(0);
  expect(await deliverOwnMessage({ kind: "account", userId: OWNER, role: "comment" }, t.id, message)).toBe(0);
  expect(calls).toHaveLength(0);
});

test("a member's own webhook: every message for any role, a mention only where they may mention", async () => {
  await member("m1", "comment");
  await connect("m1", "ChatGPT");
  await createWebhook("m1", input({ name: "all", messageMode: "all" }));
  await createWebhook("m1", input({ name: "mention" }));
  const t = await thread();
  const view: ReviewViewer = { kind: "member", userId: "m1", role: "comment" };
  // A commenter cannot call an agent, so only "every message" fires.
  expect(await deliverOwnMessage(view, t.id, { id: t.messageId, body: "@chatgpt hi" })).toBe(1);
  await fixture.db().update(schema.projectAccess).set({ role: "edit" }).where(eq(schema.projectAccess.userId, "m1"));
  expect(await deliverOwnMessage(view, t.id, { id: t.messageId, body: "@chatgpt hi" })).toBe(2);
});

test("access taken away stops the calls", async () => {
  await member("m1", "edit");
  await createWebhook("m1", input({ messageMode: "all" }));
  const t = await thread();
  await fixture.db().update(schema.projectAccess).set({ revokedAt: new Date() }).where(eq(schema.projectAccess.userId, "m1"));
  const view: ReviewViewer = { kind: "member", userId: "m1", role: "edit" };
  expect(await deliverOwnMessage(view, t.id, { id: t.messageId, body: "hi" })).toBe(0);
});

test("a blocked account's webhooks are not called", async () => {
  await createWebhook(OWNER, input({ messageMode: "all", onLead: true }));
  const t = await thread();
  await fixture.db().insert(schema.accountBan).values({ userId: OWNER, bannedByEmail: "admin@example.com" });
  expect(await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "hi" })).toBe(0);
});

test("a webhook switched off, or not listening to messages, sends nothing", async () => {
  await createWebhook(OWNER, input({ messageMode: "all", enabled: false }));
  await createWebhook(OWNER, input({ onMessage: false, onLead: true, messageMode: "all" }));
  const t = await thread();
  expect(await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "hi" })).toBe(0);
});

test("a refused call marks the row; the next accepted one clears the mark", async () => {
  await createWebhook(OWNER, input({ messageMode: "all" }));
  const t = await thread();
  answer = { ok: false, status: 401, error: "http_4xx" };
  await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "hi" });
  expect((await listWebhooks(OWNER))[0]?.lastFailed).toBe(true);
  answer = { ok: true, status: 200, body: "" };
  await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "hi" });
  expect((await listWebhooks(OWNER))[0]?.lastFailed).toBe(false);
});

test("saving a new address clears the mark; a test call never touches it", async () => {
  const made = await createWebhook(OWNER, input({ messageMode: "all" }));
  const t = await thread();
  answer = { ok: false, status: null, error: "timeout" };
  await deliverOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "hi" });
  answer = { ok: true, status: 200, body: "" };
  expect((await sendTest("https://hooks.example.com/x", "k")).ok).toBe(true);
  expect(bodyOf(calls.at(-1)).event).toBe("test");
  expect((await listWebhooks(OWNER))[0]?.lastFailed).toBe(true);
  await updateWebhook(OWNER, made?.id ?? "", input({ messageMode: "all", key: undefined }));
  expect((await listWebhooks(OWNER))[0]?.lastFailed).toBe(true);
  await updateWebhook(OWNER, made?.id ?? "", input({ messageMode: "all", key: undefined, url: "https://hooks.example.com/2" }));
  expect((await listWebhooks(OWNER))[0]?.lastFailed).toBe(false);
});

test("the detached hook delivers without being awaited, and a throwing sender breaks nothing", async () => {
  await createWebhook(OWNER, input({ messageMode: "all" }));
  const t = await thread();
  noteOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "hi" });
  await settleWebhooks();
  expect(calls).toHaveLength(1);
  setTestWebhookSender(async () => {
    throw new Error("boom");
  });
  noteOwnMessage(OWNER_VIEW, t.id, { id: t.messageId, body: "hi" });
  await settleWebhooks();
  expect((await listWebhooks(OWNER))[0]?.lastFailed).toBe(true);
});

async function lead(position: number): Promise<string> {
  const project = await demo();
  const row = await insertLead(
    project.id,
    "order",
    [{ key: "name", type: "short_text", label: "Name", value: "Anna" }],
    "demo.birta.orb.local",
  );
  await fixture.db().update(schema.lead).set({ monthPosition: position }).where(eq(schema.lead.id, row.id));
  return row.id;
}

test("a lead calls the owner's and an editor's webhooks, not a viewer's, with every field", async () => {
  await member("ed", "edit");
  await member("vw", "view");
  await member("cm", "comment");
  await createWebhook(OWNER, input({ name: "o", onLead: true }));
  await createWebhook("ed", input({ name: "e", onMessage: false, onLead: true, url: "https://hooks.example.com/ed" }));
  await createWebhook("vw", input({ name: "v", onLead: true }));
  await createWebhook("cm", input({ name: "c", onLead: true }));
  await createWebhook(OWNER, input({ name: "messages only" }));
  const id = await lead(1);
  expect(await deliverLead((await demo()).id, id)).toBe(2);
  expect(calls.map((call) => call.url).sort()).toEqual([
    "https://hooks.example.com/ed",
    "https://hooks.example.com/routine/1",
  ]);
  const body = bodyOf(calls[0]);
  expect(body.event).toBe("lead.created");
  const sent = body.lead as { id: string; form: string; fields: unknown[]; url: string };
  expect(sent.id).toBe(id);
  expect(sent.form).toBe("order");
  expect(sent.fields).toEqual([{ key: "name", type: "short_text", label: "Name", value: "Anna" }]);
  expect(sent.url).toContain(id);
});

// Leads are never locked, so one deep into the month still travels whole.
test("a lead past the old monthly count travels with all its fields", async () => {
  await createWebhook(OWNER, input({ onLead: true }));
  const id = await lead(11);
  expect(await deliverLead((await demo()).id, id)).toBe(1);
  const sent = bodyOf(calls[0]).lead as Record<string, unknown>;
  expect(sent.fields).toEqual([{ key: "name", type: "short_text", label: "Name", value: "Anna" }]);
  expect("locked" in sent).toBe(false);
});
