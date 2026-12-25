import { requireMcpAuth } from "@better-auth/mcp";
import { and, count, eq, gt, isNull, ne } from "drizzle-orm";

import { BUILT_IN_CLIENT_ID } from "@/extensions/built-in-agent";
import { getAuthConfig, getCompanyConfig } from "@/lib/config";
import { getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { oauthRefreshToken } from "@/lib/db/schema";
import { mcpEndpointUrl } from "@/lib/mcp/endpoint";

/** Who is calling the online MCP: the account, and the OAuth client it connected through. */
export interface McpCaller {
  userId: string;
  clientId: string;
}

/** The caller a verified access token names, or null when a claim is missing. */
function callerFromClaims(claims: { sub?: unknown; azp?: unknown }): McpCaller | null {
  const userId: unknown = claims.sub;
  const clientId: unknown = claims.azp;
  if (typeof userId !== "string" || typeof clientId !== "string") return null;
  return { userId, clientId };
}

/**
 * The caller behind a live MCP access token, or null when the request carries none, or
 * one that is forged, expired or issued for another resource. The token is a JWT the
 * authorization server signed, so it is checked against its keys without a lookup.
 *
 * The client travels with the account because an agent's message in a review thread
 * is signed with the tool it connected through.
 */
export async function mcpCaller(req: Request): Promise<McpCaller | null> {
  const seen: { caller: McpCaller | null } = { caller: null };
  const verify = requireMcpAuth(
    getAuth(),
    (_req, claims) => {
      seen.caller = callerFromClaims(claims);
      return new Response(null, { status: 204 });
    },
    { resource: mcpEndpointUrl(), issuer: getAuthConfig().BETTER_AUTH_URL },
  );
  await verify(req);
  return seen.caller;
}

/**
 * Whether the owner has at least one live agent/chat connection (a usable
 * OAuth grant). The panel uses this to decide between "connect
 * your agent" and "ask your agent to publish"; a grant counts
 * while its refresh token can still mint access. The built-in agent's own grant is not a
 * connection the person made, so it never counts.
 */
export async function hasChatConnection(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(oauthRefreshToken)
    .where(
      and(
        eq(oauthRefreshToken.userId, userId),
        gt(oauthRefreshToken.expiresAt, new Date()),
        isNull(oauthRefreshToken.revoked),
        ne(oauthRefreshToken.clientId, BUILT_IN_CLIENT_ID),
      ),
    );
  return (row?.n ?? 0) > 0;
}

/**
 * Whether this account has EVER connected an agent. Product analytics labels a
 * connection with whether it is the account's first. Unlike
 * hasChatConnection, an expired grant still counts: it is proof the owner once got an
 * agent connected. Called before the connection being reported is recorded.
 */
export async function hasAnyAgentConnection(userId: string): Promise<boolean> {
  const [grant] = await getDb()
    .select({ id: oauthRefreshToken.id })
    .from(oauthRefreshToken)
    // The built-in agent's own tokens are not a connected external agent.
    .where(and(eq(oauthRefreshToken.userId, userId), ne(oauthRefreshToken.clientId, BUILT_IN_CLIENT_ID)))
    .limit(1);
  return grant !== undefined;
}

/**
 * 401 that tells the chat to (re)authorize through the site: the
 * WWW-Authenticate resource_metadata pointer is what MCP clients follow to
 * start the OAuth flow. Body mirrors the JSON-RPC error shape
 * better-auth's withMcpAuth emits so clients treat both identically.
 */
export function mcpUnauthorized(): Response {
  const wwwAuthenticate = `Bearer resource_metadata="${getAuthConfig().BETTER_AUTH_URL}/.well-known/oauth-protected-resource"`;
  const productName = getCompanyConfig().COMPANY_PRODUCT_NAME;
  return Response.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: `Unauthorized: authorize this connection through the ${productName} site and try again.`,
        "www-authenticate": wwwAuthenticate,
      },
      id: null,
    },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": wwwAuthenticate,
        "Access-Control-Expose-Headers": "WWW-Authenticate",
      },
    },
  );
}
