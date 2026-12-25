import { getAuth } from "@/lib/auth";
import { isDevStack } from "@/lib/config";

// RFC 9728 protected-resource metadata: the /mcp endpoint's 401 points here so
// the chat learns which authorization server to talk to.
// The mcp plugin answers this path itself, before any auth route matches.
// getAuth() stays inside the handler because next build runs env-less.
export async function GET(req: Request): Promise<Response> {
  return getAuth().handler(req);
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
