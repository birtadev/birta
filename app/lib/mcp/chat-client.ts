// Who is connecting, as the sign-in and consent screens show it. Chats register
// themselves (open dynamic client registration), so the name and logo they send are
// whatever they chose to claim. A brand mark is therefore drawn only from what cannot
// be faked: the registered callbacks. A code is only ever delivered to them, so a
// client whose every callback is on chatgpt.com can only ever hand the grant to OpenAI.

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { oauthClient } from "@/lib/db/schema";
import { toolName } from "@/lib/mcp/client-name";

/** The chats whose own mark the screens may draw. */
export type ChatMark = "chatgpt" | "claude";

/** A connecting chat as the screens present it. */
export interface ChatClient {
  /** The name it registered under, or "" when it gave none. */
  name: string;
  /** Its own mark when its callbacks prove who it is, else null for a neutral one. */
  mark: ChatMark | null;
}

/** The hosts each chat's OAuth callback lives on. */
const CALLBACK_HOSTS: readonly (readonly [ChatMark, readonly string[]])[] = [
  ["chatgpt", ["chatgpt.com", "chat.openai.com"]],
  ["claude", ["claude.ai"]],
];

/** The host of a callback, or null for anything that is not an https URL. */
function callbackHost(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:" ? parsed.hostname : null;
  } catch (_error: unknown) {
    return null;
  }
}

/**
 * The chat every one of these callbacks belongs to, or null. One stray callback
 * elsewhere is enough to withhold the mark: that is where a code could be sent.
 */
export function markForCallbacks(redirectUris: readonly string[]): ChatMark | null {
  const hosts = redirectUris.filter((url) => url.trim() !== "").map(callbackHost);
  if (hosts.length === 0) return null;
  const owner = CALLBACK_HOSTS.find(([, allowed]) =>
    hosts.every((host) => host !== null && allowed.includes(host)),
  );
  return owner ? owner[0] : null;
}

/** The connecting chat by its client id; an unknown id reads as a nameless chat. */
export async function chatClient(clientId: string): Promise<ChatClient> {
  const [row] = await getDb()
    .select({ name: oauthClient.name, redirectUris: oauthClient.redirectUris })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, clientId))
    .limit(1);
  if (!row) return { name: "", mark: null };
  return { name: toolName(row.name), mark: markForCallbacks(row.redirectUris) };
}
