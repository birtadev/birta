// Dev-only CORS for the online-MCP OAuth endpoints. Production MCP clients (chat
// connections) authorize server-side and need no CORS, so this stays off there.
// A browser-based MCP client run locally (the MCP Inspector) does the OAuth flow
// cross-origin from its own page, so its DCR/token fetches need CORS — but only
// on a dev stack and only for origins the stack already trusts.

import { getAuthConfig, isDevStack } from "@/lib/config";

// Request headers browser MCP clients send on discovery/OAuth calls; the SDK
// tags requests with mcp-protocol-version, which the default allowlist omits.
const ALLOW_HEADERS = "Content-Type, Authorization, mcp-protocol-version";

/**
 * CORS headers for a dev-stack OAuth request whose Origin is trusted, else `{}`.
 * Reflects the Origin (never `*`) so the allowance is scoped to the configured
 * trusted origins rather than any page.
 */
export function mcpOAuthCorsHeaders(req: Request): Record<string, string> {
  if (!isDevStack()) return {};
  const origin = req.headers.get("origin");
  if (!origin) return {};
  const trusted = getAuthConfig()
    .AUTH_TRUSTED_ORIGINS.split(",")
    .map((o) => o.trim())
    .filter((o) => o !== "");
  if (!trusted.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": ALLOW_HEADERS,
    "Access-Control-Expose-Headers": "WWW-Authenticate",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/** Stamp the dev-only OAuth CORS headers onto a response (no-op in prod). */
export function withMcpOAuthCors(res: Response, req: Request): Response {
  for (const [name, value] of Object.entries(mcpOAuthCorsHeaders(req))) {
    res.headers.set(name, value);
  }
  return res;
}
