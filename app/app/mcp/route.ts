import { createMcpHandler } from "mcp-handler";
import { after } from "next/server";

import { noteOnlineUse } from "@/lib/admin/connection-use";
import { guardMcpTools } from "@/lib/admin/mcp-guard";
import { instrumentMcpServer } from "@/lib/agent-calls/mcp";
import { getConnectorSlug } from "@/lib/config";
import { BUILT_IN_CLIENT_ID } from "@/extensions/built-in-agent";
import { mcp } from "@/extensions/mcp";
import { chatClient } from "@/lib/mcp/chat-client";
import { registerEvents } from "@/lib/mcp/events/register";
import { mcpCaller, mcpUnauthorized } from "@/lib/mcp/session";
import { registerTools } from "@/lib/mcp/tools";

import pkg from "../../package.json" with { type: "json" };

// Browser-based MCP clients preflight every POST (the Authorization header),
// so the endpoint must speak CORS like the discovery routes do.
const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  // mcp-method and mcp-name are what a 2026-07-28 client adds to every POST. A 2025-era
  // client still replays mcp-session-id: an extension may keep its session there (below).
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name",
  "Access-Control-Expose-Headers": "WWW-Authenticate, mcp-session-id",
  "Access-Control-Max-Age": "86400",
};

/** Return the response with the CORS headers stamped on. */
function withCors(res: Response): Response {
  for (const [name, value] of Object.entries(CORS_HEADERS)) {
    res.headers.set(name, value);
  }
  return res;
}

/**
 * The online MCP endpoint: a chat connects here with the OAuth
 * bearer token it obtained through the site. The handler is built per request
 * because the tools close over the authenticated owner; both protocol eras are
 * served statelessly (2026-07-28 natively, 2025-era clients through the SDK's
 * stateless fallback), so nothing is lost.
 */
async function handler(req: Request): Promise<Response> {
  const caller = await mcpCaller(req);
  if (!caller) return withCors(mcpUnauthorized());
  await noteOnlineUse(caller.userId, caller.clientId);
  let flush: (() => Promise<void>) | undefined;
  const res = await createMcpHandler(
    (server) => {
      // A banned account's calls and changes to a blocked project are refused.
      // Both hooks sit on tool registration, so they go in before any tool is registered.
      guardMcpTools(server, caller.userId);
      // Every method this chat sends is recorded once it is answered.
      instrumentMcpServer(server, {
        userId: caller.userId,
        client: async () => (await chatClient(caller.clientId)).name,
        connection: "online",
      });
      registerTools(server, caller);
      // A connected agent may subscribe to its mentions; the built-in one is
      // called by its own queue and never subscribes.
      if (caller.clientId !== BUILT_IN_CLIENT_ID) registerEvents(server, caller);
      // Outermost, so the watcher sees the call as the agent did, refusals included.
      flush = mcp.watch(server, caller.userId);
    },
    { serverInfo: { name: getConnectorSlug(), version: pkg.version } },
  )(req);
  // The answer is streamed, so the tool runs after this returns: flush once it is sent.
  after(async () => {
    await flush?.();
  });
  return withCors(res);
}

/** CORS preflight for browser-based MCP clients. */
function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

const route = mcp.wrap(handler);

// POST only: both protocol eras are stateless, so there is no session stream to GET
// and no session to DELETE.
export { route as POST, preflight as OPTIONS };
