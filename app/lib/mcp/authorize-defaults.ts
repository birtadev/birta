// What a chat's OAuth request leaves out and the provider would read the wrong way.
// A chat from before RFC 8707 names no resource: its token would carry no audience and
// /mcp would refuse it. A chat that does not ask for offline_access gets no refresh
// token: it would sign in again every hour and never count as connected. The 1.6
// plugin gave every chat both, so the requests are completed here.

import { fetchClientMetadataResource } from "@better-auth/cimd/node";

import { mcpEndpointUrl } from "@/lib/mcp/endpoint";
import { MCP_AUTHORIZE_ENDPOINT, MCP_REGISTER_ENDPOINT } from "@/lib/mcp/redirect-guard";

const OFFLINE_ACCESS = "offline_access";
const METADATA_FETCH_TIMEOUT_MS = 5_000;

/**
 * The scopes a registered client may ask for: null when it listed none (any of the
 * provider's), undefined when there is no such client.
 */
export type ClientScopes = (clientId: string) => Promise<readonly string[] | null | undefined>;

/** Request parameters to put back, in the query or the body: authorize reads either. */
export type CompletedParams = { query: Record<string, unknown> } | { body: Record<string, unknown> };

/** Whether a value is a plain parameter record. */
function isParams(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A space-separated scope with offline_access in it. */
function withOfflineAccess(scope: string): string {
  const scopes = scope.split(" ").filter((s) => s !== "");
  return scopes.includes(OFFLINE_ACCESS) ? scope : [...scopes, OFFLINE_ACCESS].join(" ");
}

/**
 * Whether the provider would accept offline_access from this client: a client that
 * registered no scopes may ask for any, one that listed its scopes only for those. A
 * client nobody can tell about is left as it asked.
 */
async function clientAllowsOfflineAccess(clientId: unknown, scopesOf: ClientScopes): Promise<boolean> {
  if (typeof clientId !== "string") return false;
  const scopes = await scopesOf(clientId);
  if (scopes === undefined) return false;
  return scopes === null || scopes.includes(OFFLINE_ACCESS);
}

/**
 * The scopes a metadata-document chat lists, read before the provider has stored it:
 * a chat's first authorize comes before its row exists. Same SSRF-safe fetch the CIMD
 * plugin uses; anything that does not read as a document counts as unknown.
 */
export async function metadataDocumentScopes(clientId: string): Promise<readonly string[] | null | undefined> {
  if (!clientId.startsWith("https://")) return undefined;
  try {
    // The fetcher honours a signal but has no deadline of its own; a chat's discovery
    // gives up after about ten seconds, so a slow document must not hold authorize.
    const res = await fetchClientMetadataResource(clientId, { signal: AbortSignal.timeout(METADATA_FETCH_TIMEOUT_MS) });
    if (!res.ok) return undefined;
    const doc: unknown = await res.json();
    if (typeof doc !== "object" || doc === null) return undefined;
    if (!("scope" in doc) || doc.scope === undefined) return null;
    return typeof doc.scope === "string" ? doc.scope.split(" ").filter((s) => s !== "") : undefined;
  } catch (_error: unknown) {
    return undefined;
  }
}

/** A registration that lists its scopes, with offline_access among them. */
function completedRegistration(body: unknown): CompletedParams | null {
  if (!isParams(body) || typeof body.scope !== "string") return null;
  const scope = withOfflineAccess(body.scope);
  return scope === body.scope ? null : { body: { ...body, scope } };
}

/** Authorize parameters with the MCP resource and, where the client may have it, offline_access. */
async function completedAuthorize(
  method: string,
  query: unknown,
  body: unknown,
  scopesOf: ClientScopes,
): Promise<CompletedParams | null> {
  // Authorize takes its parameters from the query on GET and from the body on POST.
  const fromBody = method === "POST";
  const params = fromBody ? body : query;
  if (!isParams(params)) return null;
  const completed = { ...params };
  if (!("resource" in completed)) completed.resource = mcpEndpointUrl();
  // No scope means the client's registered ones, which the provider already reads.
  if (typeof completed.scope === "string" && (await clientAllowsOfflineAccess(completed.client_id, scopesOf))) {
    completed.scope = withOfflineAccess(completed.scope);
  }
  if (completed.resource === params.resource && completed.scope === params.scope) return null;
  return fromBody ? { body: completed } : { query: completed };
}

/** The request's parameters completed as above, or null when nothing is missing. */
export async function completeOAuthRequest(
  path: string,
  method: string,
  query: unknown,
  body: unknown,
  scopesOf: ClientScopes,
): Promise<CompletedParams | null> {
  if (path === MCP_REGISTER_ENDPOINT) return completedRegistration(body);
  if (path === MCP_AUTHORIZE_ENDPOINT) return completedAuthorize(method, query, body, scopesOf);
  return null;
}
