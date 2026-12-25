// The short name a person's own connected agent is mentioned by in a thread:
// "@claude", "@hermes". Connections carry no technical name of the tool — a chat
// registers itself under any name it likes — so the name is derived: a table of the tools we
// know first (the chat brands proven by their callbacks, then self-declared names), and
// for anything else the first word of what the tool called itself. Every connection of
// one tool lands on one short name, which is what lets one mention call them all.

import { and, eq, gt, isNull, ne } from "drizzle-orm";

import { BUILT_IN_CLIENT_ID } from "@/extensions/built-in-agent";
import { getConnectorSlug } from "@/lib/config";
import { getDb } from "@/lib/db";
import { oauthRefreshToken, oauthClient } from "@/lib/db/schema";
import { toolName } from "@/lib/mcp/client-name";
import { markForCallbacks, type ChatMark } from "@/lib/mcp/chat-client";

/** A tool as the mention list shows it: what to type after "@", and the tool's name. */
export interface AgentHandle {
  handle: string;
  label: string;
}

/** One tool the person connected, with every connection that answers to its short name. */
export interface ConnectedAgent extends AgentHandle {
  clientIds: string[];
}

/** Chats whose callbacks prove who they are; the brand outranks any self-declared name. */
const BY_MARK: Record<ChatMark, AgentHandle> = {
  chatgpt: { handle: "chatgpt", label: "ChatGPT" },
  claude: { handle: "claude-ai", label: "Claude" },
};

// Self-declared names of the tools we know, matched on the lowercased name. Order
// matters: "claude code" must win over the bare "claude" of the chat.
const BY_NAME: readonly (readonly [RegExp, AgentHandle])[] = [
  [/^claude[\s-]?code\b/, { handle: "claude", label: "Claude Code" }],
  [/^claude$/, BY_MARK.claude],
  [/^chatgpt\b/, BY_MARK.chatgpt],
  [/^codex\b/, { handle: "codex", label: "Codex" }],
  [/^cursor\b/, { handle: "cursor", label: "Cursor" }],
  [/^hermes\b/, { handle: "hermes", label: "Hermes Agent" }],
  [/^gemini\b/, { handle: "gemini", label: "Gemini" }],
  [/^grok\b/, { handle: "grok", label: "Grok" }],
  [/^opencode\b/, { handle: "opencode", label: "OpenCode" }],
];

/** Latin letters and digits only, without accents: a short name is typed, not copied. */
function firstWord(name: string): string {
  const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  return /^[a-z0-9]+/.exec(plain)?.[0] ?? "";
}

/**
 * The short name of a connection from what it called itself and, for an online chat,
 * its callbacks; null when nothing usable is there or the name is the built-in agent's.
 */
export function handleFor(
  storedName: string | null | undefined,
  redirectUris: readonly string[] = [],
): AgentHandle | null {
  const mark = markForCallbacks(redirectUris);
  if (mark !== null) return BY_MARK[mark];
  const name = toolName(storedName);
  if (name === "") return null;
  const lower = name.toLowerCase();
  const known = BY_NAME.find(([pattern]) => pattern.test(lower));
  if (known) return known[1];
  const handle = firstWord(name);
  // "@birta" is the built-in agent.
  if (handle === "" || handle === getConnectorSlug()) return null;
  return { handle, label: name };
}

/** The short name of an online connection by its OAuth client. */
export async function onlineHandle(clientId: string): Promise<AgentHandle | null> {
  if (clientId === BUILT_IN_CLIENT_ID) return null;
  const [row] = await getDb()
    .select({ name: oauthClient.name, redirectUris: oauthClient.redirectUris })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, clientId))
    .limit(1);
  return row ? handleFor(row.name, row.redirectUris) : null;
}

/**
 * The person's own agents, one per short name: live chat grants (as hasChatConnection
 * counts them). The built-in agent is not one.
 */
export async function connectedAgents(userId: string): Promise<ConnectedAgent[]> {
  const grants = await getDb()
      .selectDistinct({
        clientId: oauthRefreshToken.clientId,
        name: oauthClient.name,
        redirectUris: oauthClient.redirectUris,
      })
      .from(oauthRefreshToken)
      .innerJoin(oauthClient, eq(oauthClient.clientId, oauthRefreshToken.clientId))
      .where(
        and(
          eq(oauthRefreshToken.userId, userId),
          gt(oauthRefreshToken.expiresAt, new Date()),
          isNull(oauthRefreshToken.revoked),
          ne(oauthRefreshToken.clientId, BUILT_IN_CLIENT_ID),
        ),
      );
  const byHandle = new Map<string, ConnectedAgent>();
  const entry = (found: AgentHandle): ConnectedAgent => {
    const known = byHandle.get(found.handle);
    if (known) return known;
    const created: ConnectedAgent = { ...found, clientIds: [] };
    byHandle.set(found.handle, created);
    return created;
  };
  for (const grant of grants) {
    const found = handleFor(grant.name, grant.redirectUris);
    if (found) entry(found).clientIds.push(grant.clientId);
  }
  return [...byHandle.values()].sort((a, b) => a.handle.localeCompare(b.handle));
}

/** Whether an OAuth client still has a live grant from this person: revoking ends delivery. */
export async function hasLiveGrant(userId: string, clientId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ clientId: oauthRefreshToken.clientId })
    .from(oauthRefreshToken)
    .where(
      and(
        eq(oauthRefreshToken.userId, userId),
        eq(oauthRefreshToken.clientId, clientId),
        gt(oauthRefreshToken.expiresAt, new Date()),
          isNull(oauthRefreshToken.revoked),
      ),
    )
    .limit(1);
  return row !== undefined;
}
