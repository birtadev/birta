// The handshake that lets a reader onto a site host: a page
// navigation is sent to the panel gate, and the single-use grant it mints comes back
// here to be turned into this host's cookie.

import { getPublicBaseUrl } from "@/lib/config";
import { issueSessionCookie, redeemGrant, reviewViewerClaim, type AccessScope } from "@/lib/review/access";
import { PER_VIEWER_HEADERS, safeVersionPath, siteAccessPath } from "@/lib/review/gate";

/**
 * Send a page navigation to the panel gate, carrying where it meant to land.
 *
 * `routePrefix` is what the edge put in front of the site's own path when it rewrote
 * the request ("/api/site/<project>", "/api/preview/<label>", "/api/custom"): the page
 * is taken from the request line, which is still encoded — the route's own segments
 * arrive decoded, and rebuilding from them would turn a file named "a?b.html" into a
 * path plus a query string.
 */
export function toGate(req: Request, host: string, routePrefix: string, path: string[]): Response {
  const url = new URL(req.url);
  const inside = url.pathname.toLowerCase().startsWith(routePrefix.toLowerCase())
    ? url.pathname.slice(routePrefix.length)
    : `/${path.join("/")}`;
  const next = safeVersionPath(`${inside === "" ? "/" : inside}${url.search}`);
  // Absolute, and against the panel's own origin: the request arrived on the site
  // host, so a relative Location would point back at the site, not at the panel.
  const gate = new URL(siteAccessPath(host, next), getPublicBaseUrl());
  return new Response(null, {
    status: 302,
    headers: {
      Location: gate.toString(),
      ...PER_VIEWER_HEADERS,
      "Referrer-Policy": "no-referrer",
    },
  });
}

/** Send the browser on without spending anything — a grant that was already used. */
function recover(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: location, ...PER_VIEWER_HEADERS, "Referrer-Policy": "no-referrer" },
  });
}

/** Redeem a grant minted by the panel: set this host's cookie and carry on inward. */
export async function acceptGrant(req: Request, host: string, scope: AccessScope, root = ""): Promise<Response> {
  const url = new URL(req.url);
  // On an instance of one address the page sits under the site's root path.
  const page = safeVersionPath(url.searchParams.get("next"));
  const next = `${root}${page}`;
  const spent = await redeemGrant(url.searchParams.get("g") ?? "", scope);
  if (spent === null) {
    // A grant is an ordinary history entry: Back, a reload from history or a
    // prefetcher touching it first all arrive here with one already spent. If the
    // cookie is in hand, the handshake it belonged to worked — carry on inward. If it
    // is not, ask the panel for a fresh one; the gate itself bounds the round trips.
    if (reviewViewerClaim(req, scope) !== null) return recover(next);
    return recover(new URL(siteAccessPath(host, page), getPublicBaseUrl()).toString());
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: next,
      "Set-Cookie": issueSessionCookie(scope, spent.userId, spent.sessionId),
      ...PER_VIEWER_HEADERS,
      "Referrer-Policy": "no-referrer",
    },
  });
}
