import { getAuth } from "@/lib/auth";
import { registeredClientName } from "@/lib/mcp/client-name";
import { events } from "@/extensions/events";
import { isAuthorizeRequest, MCP_CONSENT_PATH } from "@/lib/mcp/consent";
import { consentClient } from "@/lib/mcp/consent-code";
import { withCurrentOAuthPath } from "@/lib/mcp/oauth-legacy-paths";
import { mcpOAuthCorsHeaders, withMcpOAuthCors } from "@/lib/mcp/cors";
import { hasAnyAgentConnection } from "@/lib/mcp/session";
import { ownerFromSession } from "@/lib/owner";
import { logQuietly } from "@/lib/logger";
import { captureAgentConnected } from "@/lib/product-events/events";

// Thin lazy wrappers instead of module-scope toNextJsHandler(): next build
// evaluates this module without env, so the auth instance must not be
// created at import time.

/** Record a chat's connection once it holds a code; never fails the grant. */
async function reportConnection(userId: string, clientId: string | null): Promise<void> {
  // Asked before the chat exchanges its code for a token, so an owner connecting
  // their first chat still reads as a first connection.
  captureAgentConnected(userId, {
    firstConnection: !(await hasAnyAgentConnection(userId)),
  });
  // The chat's name is the one it registered itself under.
  events.ownerChanged(userId, {
    kind: "agent",
    client: clientId === null ? "" : await registeredClientName(clientId),
  });
}

/** logQuietly, not the logger: these reports are not awaited, and the logger reads config. */
function logReportFailure(error: unknown): void {
  logQuietly("warn", "product_events.online_connect_report_failed", {
    error: error instanceof Error ? error.message : String(error),
  });
}

/**
 * A chat the owner had already allowed gets its code straight from authorize, as a
 * redirect to the chat's callback. Read off the response rather than hooked inside
 * the plugin: that endpoint finishes by throwing its redirect, which an after-hook
 * would never see.
 */
async function reportAuthorizeConnection(req: Request, response: Response): Promise<void> {
  try {
    if (!isAuthorizeRequest(req)) return;
    const location = response.headers.get("location");
    if (location === null) return;
    // Resolved against the request, so a relative Location still parses.
    if (!new URL(location, req.url).searchParams.has("code")) return;
    const userId = await ownerFromSession(req);
    if (!userId) return;
    await reportConnection(userId, new URL(req.url).searchParams.get("client_id"));
  } catch (error: unknown) {
    logReportFailure(error);
  }
}

/** Whether a request is the owner's answer on the consent page. */
function isConsentAnswer(req: Request): boolean {
  return new URL(req.url).pathname.replace(/\/+$/, "") === MCP_CONSENT_PATH;
}

/** The chat a consent answer is for, read from the signed query it answers with. */
async function answeredClient(req: Request): Promise<string | null> {
  try {
    const body: unknown = await req.clone().json();
    if (typeof body !== "object" || body === null || !("oauth_query" in body)) return null;
    if (typeof body.oauth_query !== "string") return null;
    return await consentClient(body.oauth_query);
  } catch (error: unknown) {
    logReportFailure(error);
    return null;
  }
}

/** A chat allowed on the consent page gets its code from the consent answer instead. */
async function reportConsentConnection(
  req: Request,
  response: Response,
  clientId: string | null,
): Promise<void> {
  try {
    if (!response.ok) return;
    const body: unknown = await response.clone().json();
    if (typeof body !== "object" || body === null || !("url" in body)) return;
    if (typeof body.url !== "string") return;
    // A refusal carries the chat's callback too, with an error instead of a code.
    if (!new URL(body.url).searchParams.has("code")) return;
    const userId = await ownerFromSession(req);
    if (!userId) return;
    await reportConnection(userId, clientId);
  } catch (error: unknown) {
    logReportFailure(error);
  }
}

/** Auth GET endpoints (session, OAuth discovery/authorize) served by Better Auth. */
export async function GET(incoming: Request): Promise<Response> {
  const req = withCurrentOAuthPath(incoming);
  const response = withMcpOAuthCors(await getAuth().handler(req), req);
  // Not awaited: analytics must not hold the chat's redirect back.
  void reportAuthorizeConnection(req, response);
  return response;
}

/** Auth POST endpoints (send code, sign in/out, OAuth register/token/consent) served by Better Auth. */
export async function POST(incoming: Request): Promise<Response> {
  const req = withCurrentOAuthPath(incoming);
  if (!isConsentAnswer(req)) return withMcpOAuthCors(await getAuth().handler(req), req);
  const clientId = await answeredClient(req);
  const response = withMcpOAuthCors(await getAuth().handler(req), req);
  // Not awaited: analytics must not hold the chat's redirect back.
  void reportConsentConnection(req, response, clientId);
  return response;
}

/**
 * CORS preflight — dev-only, so a browser-based MCP client's cross-origin OAuth
 * register/token calls pass. Empty headers in prod (or for an untrusted origin)
 * leave the preflight unauthorized, so server-side clients stay unaffected.
 */
export function OPTIONS(req: Request): Response {
  return new Response(null, { status: 204, headers: mcpOAuthCorsHeaders(req) });
}
