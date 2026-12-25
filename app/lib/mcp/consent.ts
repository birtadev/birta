// The consent step of a chat's connection. Signing in proves who the owner is but
// tells them nothing about what the chat gets, and the ChatGPT plugin guidelines ask
// for every permission to be named before it is granted. The provider sends an owner
// who has not allowed the chat yet to the consent page (/oauth/consent → POST
// /oauth2/consent) and lets a chat already allowed straight through: consent is asked
// once per chat, not on every reconnect.

import { MCP_AUTHORIZE_PATH } from "@/lib/mcp/oauth-resume";

/** The provider's consent endpoint the consent page answers to. */
export const MCP_CONSENT_PATH = "/api/auth/oauth2/consent";

/** Where the provider sends the owner to decide; the page lives at app/oauth/consent. */
export const CONSENT_PAGE = "/oauth/consent";

/** Whether a request is the chat's authorize call. */
export function isAuthorizeRequest(req: Request): boolean {
  // Trailing slash trimmed: the same endpoint either way.
  return new URL(req.url).pathname.replace(/\/+$/, "") === MCP_AUTHORIZE_PATH;
}
