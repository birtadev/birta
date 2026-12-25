// Which chat a consent request belongs to. The provider sends the owner to the consent
// page with the chat's authorize query signed, and the same signed query is what the
// page answers with. Only a query that still verifies is trusted: whoever builds a
// link chooses its client_id, but cannot sign one.

import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";

import { getAuth } from "@/lib/auth";

/** What the consent screen shows about a live request: the chat and where its access goes. */
export interface ConsentTarget {
  clientId: string;
  /** The callback's host; null when the request names none that parses. */
  redirectHost: string | null;
}

/** The host of a callback URL, or null when it does not parse. */
function callbackHost(redirect: string | null): string | null {
  if (redirect === null) return null;
  try {
    const host = new URL(redirect).host;
    return host === "" ? null : host;
  } catch (_error: unknown) {
    return null;
  }
}

/**
 * The chat behind a signed consent query and the host its code will be sent to: the
 * chat's name is whatever it registered, the callback host is the one fact it cannot
 * fake. Null when the query is forged, altered or expired.
 */
export async function consentTarget(oauthQuery: string): Promise<ConsentTarget | null> {
  const { secret } = await getAuth().$context;
  if (!(await verifyOAuthQueryParams(oauthQuery, secret))) return null;
  const query = new URLSearchParams(oauthQuery);
  const clientId = query.get("client_id");
  if (clientId === null) return null;
  return { clientId, redirectHost: callbackHost(query.get("redirect_uri")) };
}

/** The chat a signed consent query is for, or null when it does not verify. */
export async function consentClient(oauthQuery: string): Promise<string | null> {
  return (await consentTarget(oauthQuery))?.clientId ?? null;
}
