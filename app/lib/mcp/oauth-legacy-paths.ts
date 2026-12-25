// The 1.6 plugin served chats' OAuth under /api/auth/mcp/*. Discovery now names
// /api/auth/oauth2/*, but a chat connected before the move remembers the old token
// endpoint: there its dead refresh token must get invalid_grant, which sends it back
// through sign-in, and not a 404 it may read as a broken connector.

const LEGACY_PREFIX = "/api/auth/mcp/";
const CURRENT_PREFIX = "/api/auth/oauth2/";
const LEGACY_ENDPOINTS = new Set(["authorize", "token", "register", "userinfo"]);

/** The request at its current OAuth path, or the request itself when it is not an old one. */
export function withCurrentOAuthPath(req: Request): Request {
  const url = new URL(req.url);
  if (!url.pathname.startsWith(LEGACY_PREFIX)) return req;
  const endpoint = url.pathname.slice(LEGACY_PREFIX.length).replace(/\/+$/, "");
  if (!LEGACY_ENDPOINTS.has(endpoint)) return req;
  url.pathname = `${CURRENT_PREFIX}${endpoint}`;
  return new Request(url, req);
}
