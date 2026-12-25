// A person's webhooks as the settings page keeps them. Only a person manages
// them, from the panel: a webhook sends project content to an address outside Birta, so
// no agent connection reaches this module.

import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { accountWebhook } from "@/lib/db/schema";
import { isCallbackUrl } from "@/lib/mcp/events/webhook";
import { openText, sealText } from "@/lib/sealed";

import { field, type AgentScope, type MessageMode, type WebhookView } from "./view";

export { field, type AgentScope, type MessageMode, type WebhookView } from "./view";

export type WebhookRow = typeof accountWebhook.$inferSelect;

/** What the window sends to create a webhook or change one. */
export interface WebhookInput {
  name: string;
  url: string;
  // undefined keeps the stored key, null removes it, a string replaces it.
  key: string | null | undefined;
  enabled: boolean;
  onMessage: boolean;
  messageMode: MessageMode;
  agentScope: AgentScope;
  handles: string[];
  onLead: boolean;
}

export type InputProblem =
  "bad_request" | "name_required" | "name_too_long" | "bad_url" | "bad_key" | "no_events" | "no_agents";

export const MAX_WEBHOOKS = 20;
const MAX_NAME = 80;
const MAX_URL = 2000;
const MAX_KEY = 500;
const MAX_HANDLES = 50;
const HANDLE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function view(row: WebhookRow): WebhookView {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    hasKey: row.key !== null,
    enabled: row.enabled,
    onMessage: row.onMessage,
    messageMode: row.messageMode === "all" ? "all" : "mention",
    agentScope: row.agentScope === "selected" ? "selected" : "any",
    handles: row.handles,
    onLead: row.onLead,
    lastFailed: row.lastError !== null,
  };
}

/** Whether an address is one Birta will call: https, public, no credentials. */
export function isWebhookUrl(value: string): boolean {
  return value.length <= MAX_URL && isCallbackUrl(value);
}

/** The key as the request carries it: absent (keep), null (remove), or a new one. */
export function keyFrom(value: unknown): { key: string | null | undefined } | InputProblem {
  if (value === undefined) return { key: undefined };
  if (value === null) return { key: null };
  if (typeof value !== "string") return "bad_request";
  const key = value.trim();
  if (key === "") return { key: undefined };
  // A header value: one line of visible characters.
  if (key.length > MAX_KEY || /[^\x21-\x7e]/.test(key)) return "bad_key";
  return { key };
}

/** Narrow an untrusted body to a webhook, or say what is wrong with it. */
export function parseWebhookInput(body: unknown): WebhookInput | InputProblem {
  if (typeof body !== "object" || body === null) return "bad_request";
  const name = field(body, "name");
  const url = field(body, "url");
  if (typeof name !== "string" || typeof url !== "string") return "bad_request";
  const trimmedName = name.trim();
  if (trimmedName === "") return "name_required";
  if (trimmedName.length > MAX_NAME) return "name_too_long";
  const trimmedUrl = url.trim();
  if (!isWebhookUrl(trimmedUrl)) return "bad_url";
  const key = keyFrom(field(body, "key"));
  if (typeof key === "string") return key;
  const onMessage = field(body, "onMessage") === true;
  const onLead = field(body, "onLead") === true;
  if (!onMessage && !onLead) return "no_events";
  const messageMode: MessageMode = field(body, "messageMode") === "all" ? "all" : "mention";
  const agentScope: AgentScope = field(body, "agentScope") === "selected" ? "selected" : "any";
  const rawHandles = field(body, "handles");
  const handles = Array.isArray(rawHandles)
    ? [...new Set(rawHandles.filter((item): item is string => typeof item === "string" && HANDLE.test(item)))]
    : [];
  if (handles.length > MAX_HANDLES) return "bad_request";
  if (onMessage && messageMode === "mention" && agentScope === "selected" && handles.length === 0) {
    return "no_agents";
  }
  return {
    name: trimmedName,
    url: trimmedUrl,
    key: key.key,
    enabled: field(body, "enabled") !== false,
    onMessage,
    messageMode,
    agentScope,
    handles,
    onLead,
  };
}

/** Whether a parse result is a refusal. */
export function isInputProblem(value: WebhookInput | InputProblem): value is InputProblem {
  return typeof value === "string";
}

/** The person's webhooks, oldest first. */
export async function listWebhooks(userId: string): Promise<WebhookView[]> {
  const rows = await getDb()
    .select()
    .from(accountWebhook)
    .where(eq(accountWebhook.userId, userId))
    .orderBy(asc(accountWebhook.createdAt), asc(accountWebhook.id));
  return rows.map(view);
}

/** Add a webhook; null when the person already has as many as an account may hold. */
export async function createWebhook(userId: string, input: WebhookInput): Promise<WebhookView | null> {
  const db = getDb();
  const held = await db
    .select({ id: accountWebhook.id })
    .from(accountWebhook)
    .where(eq(accountWebhook.userId, userId));
  if (held.length >= MAX_WEBHOOKS) return null;
  const [row] = await db
    .insert(accountWebhook)
    .values({
      id: randomUUID(),
      userId,
      name: input.name,
      url: input.url,
      key: typeof input.key === "string" ? sealText("account-webhook-cipher", input.key) : null,
      enabled: input.enabled,
      onMessage: input.onMessage,
      messageMode: input.messageMode,
      agentScope: input.agentScope,
      handles: input.handles,
      onLead: input.onLead,
    })
    .returning();
  return row ? view(row) : null;
}

/** Change the person's webhook; null when they have no such webhook. */
export async function updateWebhook(
  userId: string,
  id: string,
  input: WebhookInput,
): Promise<WebhookView | null> {
  const db = getDb();
  const mine = and(eq(accountWebhook.id, id), eq(accountWebhook.userId, userId));
  const [before] = await db.select().from(accountWebhook).where(mine).limit(1);
  if (!before) return null;
  // The mark describes the address and key it failed with; once either changes it says
  // nothing about the webhook as it now stands.
  const retargeted = before.url !== input.url || input.key !== undefined;
  const [row] = await db
    .update(accountWebhook)
    .set({
      name: input.name,
      url: input.url,
      ...(input.key === undefined
        ? {}
        : { key: input.key === null ? null : sealText("account-webhook-cipher", input.key) }),
      enabled: input.enabled,
      onMessage: input.onMessage,
      messageMode: input.messageMode,
      agentScope: input.agentScope,
      handles: input.handles,
      onLead: input.onLead,
      ...(retargeted ? { lastError: null } : {}),
    })
    .where(mine)
    .returning();
  return row ? view(row) : null;
}

/** Switch the person's webhook on or off; null when they have no such webhook. */
export async function setWebhookEnabled(
  userId: string,
  id: string,
  enabled: boolean,
): Promise<WebhookView | null> {
  const [row] = await getDb()
    .update(accountWebhook)
    .set({ enabled })
    .where(and(eq(accountWebhook.id, id), eq(accountWebhook.userId, userId)))
    .returning();
  return row ? view(row) : null;
}

/** Remove the person's webhook; false when they have no such webhook. */
export async function deleteWebhook(userId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .delete(accountWebhook)
    .where(and(eq(accountWebhook.id, id), eq(accountWebhook.userId, userId)))
    .returning({ id: accountWebhook.id });
  return rows.length > 0;
}

/** The stored key of the person's webhook, opened; null when there is none. */
export async function storedKey(userId: string, id: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ key: accountWebhook.key })
    .from(accountWebhook)
    .where(and(eq(accountWebhook.id, id), eq(accountWebhook.userId, userId)))
    .limit(1);
  return row ? openText("account-webhook-cipher", row.key) : null;
}
