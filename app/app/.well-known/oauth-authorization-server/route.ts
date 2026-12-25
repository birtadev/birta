import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";

import { getAuth } from "@/lib/auth";
import { isDevStack } from "@/lib/config";

// RFC 8414 discovery at the origin root: MCP clients look here (not under
// /api/auth) to find the authorize/token/register endpoints.
// getAuth() stays inside the handler because next build runs env-less.
export async function GET(req: Request): Promise<Response> {
  return oauthProviderAuthServerMetadata(getAuth())(req);
}

/** CORS preflight — chat clients fetch discovery from browser contexts. */
export function OPTIONS(): Response {
  // Dev stacks also allow mcp-protocol-version so a browser-based MCP client's
  // discovery preflight passes; prod keeps the original allowlist.
  const allowHeaders = isDevStack()
    ? "Content-Type, Authorization, mcp-protocol-version"
    : "Content-Type, Authorization";
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": allowHeaders,
      "Access-Control-Max-Age": "86400",
    },
  });
}
