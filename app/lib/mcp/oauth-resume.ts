// A chat's authorize request has to survive the sign-in detour. An anonymous
// chat hitting /api/auth/oauth2/authorize is bounced to /login with its query signed,
// and once a session exists the login form re-runs authorize with that query. The
// re-run has nothing to go on but the query string this module rebuilds, so whatever
// is missing here is missing from the grant the chat ends up with.

import { SIGN_IN_ERROR_PARAMS } from "@/lib/auth-sign-in-error";

/** The provider's authorize endpoint, as it is mounted under the auth route. */
export const MCP_AUTHORIZE_PATH = "/api/auth/oauth2/authorize";

/** Next adds its own params (e.g. `_rsc` on a client navigation) to the page's query. */
function isFrameworkParam(key: string): boolean {
  return key.startsWith("_");
}

/**
 * What the provider adds when it signs the query for the login page. A fresh authorize
 * signs again, so they are dropped rather than sent back as the chat's own params.
 */
const SIGNATURE_PARAMS: ReadonlySet<string> = new Set(["sig", "exp", "ba_iat", "ba_param", "ba_pl"]);

/** The login page's own params: a failed Google detour left them, not the chat. */
function isLoginPageParam(key: string): boolean {
  return SIGN_IN_ERROR_PARAMS.includes(key);
}

/**
 * The chat's parked authorize query, ready for a second pass through
 * /api/auth/oauth2/authorize; null on a plain sign-in visit.
 *
 * Everything the chat sent is forwarded rather than an allowlist of the params
 * we happen to know about: `nonce` (a chat that sent one rejects an id_token
 * without it), `resource` and `prompt` all change the resulting grant, and an
 * allowlist drops them silently — the flow still lands on the chat's callback,
 * just with a token the chat may refuse. Reflecting unknown params back is
 * safe: Better Auth validates client_id and redirect_uri against the
 * registered client, and an authorization server ignores params it does not
 * recognise (RFC 6749 §3.1).
 */
export function oauthResumeQuery(
  searchParams: Record<string, string | string[] | undefined>,
): string | null {
  // client_id is what marks this visit as a chat's parked authorize request.
  if (typeof searchParams.client_id !== "string") return null;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (isFrameworkParam(key) || isLoginPageParam(key) || SIGNATURE_PARAMS.has(key)) continue;
    if (typeof value === "string") query.append(key, value);
    else if (Array.isArray(value)) for (const item of value) query.append(key, item);
  }
  return query.toString();
}
